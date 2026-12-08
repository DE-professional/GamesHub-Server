import { randomInt } from "node:crypto";
import { z } from "zod";
import { config } from "../config.js";
import { prisma } from "../db.js";
import { describeError, uniqueViolationIndex } from "../errors.js";
import { fromUtcDateString, toUtcDateString } from "../scores/dates.js";
import { descriptionIsDrawable, nameIsDrawable } from "./drawable.js";
import { fetchAppDetails, fetchAppIds, SteamUnavailableError, type SteamAppDetails } from "./steam.js";

// Price Is Nice: the server picks three Steam games per puzzle date, stores them, and serves the
// stored picks to everyone, in round order. See docs/price-is-nice-puzzle.md.

export const PRICE_IS_NICE_SLUG = "price-is-nice";

export const ROUNDS_PER_DAY = 3;

const DATE_ROUND_INDEX = "price_is_nice_puzzles_puzzle_date_round_key";
const DATE_APP_INDEX = "price_is_nice_puzzles_puzzle_date_steam_app_id_key";

const MAX_CANDIDATES_PER_GAME = 60; // random games tried per game needed; Steam allows ~200 store requests / 5 min
const CANDIDATE_CONCURRENCY = 4;    // appdetails requests in flight at once during a pick
const MAX_STORE_ATTEMPTS = 3;       // re-reads after losing an insert race to another process
const MAX_SCREENSHOTS = 12;         // stored per game; the client downloads fewer
const MAX_NAME_LENGTH = 255;        // VarChar(255), counted in code points
const MAX_PRICE_FORMATTED_LENGTH = 32;
const APP_LIST_TTL_MS = 24 * 60 * 60 * 1000;
const FAILURE_COOLDOWN_MS = 60_000; // after a failed pick, answer 503 at once instead of asking Steam again

// Steam content descriptors: 1 some nudity or sexual content, 3 adult only sexual content,
// 4 frequent nudity or sexual content, 5 general mature content.
const BLOCKED_DESCRIPTOR_IDS = new Set([1, 3, 4, 5]);
const BLOCKED_GENRES = new Set(["nudity", "sexual content", "erotic", "anime", "romance"]);
const MIN_BLOCKED_AGE = 17;

// No puzzle can be served for this date right now (no API key, Steam unavailable, not enough
// suitable games, or a recent failure). The route answers 503 puzzle_unavailable.
export class PuzzleUnavailableError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "PuzzleUnavailableError";
    }
}

const PUZZLE_SELECT = {
    puzzleDate: true,
    round: true,
    steamAppId: true,
    name: true,
    shortDescription: true,
    priceCents: true,
    priceFormatted: true,
    screenshots: true,
} as const;

type PuzzleRow = {
    puzzleDate: Date;
    round: number;
    steamAppId: number;
    name: string;
    shortDescription: string;
    priceCents: number;
    priceFormatted: string;
    screenshots: unknown;
};

type PickedGame = {
    steamAppId: number;
    name: string;
    shortDescription: string;
    priceCents: number;
    priceFormatted: string;
    screenshots: string[];
};

type RoundPick = { round: number; game: PickedGame };

const inFlight = new Map<string, Promise<PuzzleRow[]>>(); // one pick per date at a time
const failedAt = new Map<string, number>();
const complete = new Set<string>();                         // dates known to have every round
let appListCache: { ids: number[]; fetchedAt: number } | undefined;

// The ROUNDS_PER_DAY puzzles for an open "YYYY-MM-DD" date, in play order, picking and storing
// the missing rounds on first request. Rounds already stored (e.g. a date from before three games
// a day, which has only round 0) are kept. Concurrent first requests share one pick.
export async function getPriceIsNicePuzzles(puzzleDate: string): Promise<PuzzleRow[]> {
    const existing = await findPuzzles(puzzleDate);
    if (existing.length >= ROUNDS_PER_DAY) return existing;

    // Missing key: answered at once, without logging, as before. Fixed app ids need no key.
    if (config.STEAM_API_KEY === undefined && needsRandomPick(existing)) {
        throw new PuzzleUnavailableError("STEAM_API_KEY is not set");
    }

    const failed = failedAt.get(puzzleDate);
    if (failed !== undefined && Date.now() - failed < FAILURE_COOLDOWN_MS) {
        throw new PuzzleUnavailableError("the last attempt failed less than a minute ago");
    }

    let pending = inFlight.get(puzzleDate);
    if (pending === undefined) {
        pending = completePuzzles(puzzleDate)
            .then(
                (rows) => {
                    failedAt.delete(puzzleDate);
                    return rows;
                },
                (err: unknown) => {
                    failedAt.set(puzzleDate, Date.now());
                    if (err instanceof SteamUnavailableError || err instanceof PuzzleUnavailableError) {
                        // Logged once here, not on every request that gets the 503.
                        console.warn(`Price Is Nice puzzles for ${puzzleDate} could not be picked: ${err.message}`);
                        throw new PuzzleUnavailableError(err.message);
                    }
                    throw err;
                },
            )
            .finally(() => inFlight.delete(puzzleDate));
        inFlight.set(puzzleDate, pending);
    }
    return pending;
}

// Picks a date's puzzles in the background (e.g. tomorrow's), so its first player doesn't wait
// for Steam. Does nothing once the date has every round.
export function prefetchPriceIsNicePuzzles(puzzleDate: string): void {
    if (complete.has(puzzleDate) || inFlight.has(puzzleDate)) return;
    getPriceIsNicePuzzles(puzzleDate).catch((err: unknown) => {
        // PuzzleUnavailableError was already logged (or is just a missing key / cooldown).
        if (!(err instanceof PuzzleUnavailableError)) {
            console.error(`Price Is Nice prefetch for ${puzzleDate} failed: ${describeError(err)}`);
        }
    });
}

// Response object for one stored puzzle. Built field by field, like the other response builders.
export function puzzleResponse(row: PuzzleRow) {
    const screenshots = z.array(z.string()).safeParse(row.screenshots);
    return {
        puzzleDate: toUtcDateString(row.puzzleDate),
        steamAppId: row.steamAppId,
        name: row.name,
        shortDescription: row.shortDescription,
        price: { cents: row.priceCents, formatted: row.priceFormatted },
        screenshots: screenshots.success ? screenshots.data : [],
    };
}

// A date's stored rounds, in round order.
async function findPuzzles(puzzleDate: string): Promise<PuzzleRow[]> {
    const rows = await prisma.priceIsNicePuzzle
        .findMany({
            where: { puzzleDate: fromUtcDateString(puzzleDate) },
            orderBy: { round: "asc" },
            select: PUZZLE_SELECT,
        })
        .catch((err: unknown) => {
            throw new Error(`Puzzle lookup failed: ${describeError(err)}`);
        });
    if (rows.length >= ROUNDS_PER_DAY) complete.add(puzzleDate);
    return rows.slice(0, ROUNDS_PER_DAY);
}

function missingRounds(rows: PuzzleRow[]): number[] {
    const present = new Set(rows.map((row) => row.round));
    return Array.from({ length: ROUNDS_PER_DAY }, (_, round) => round).filter((round) => !present.has(round));
}

// PRICE_IS_NICE_FIXED_APP_IDS (demos): round N uses the Nth id, unless the date already has that
// game in another round. Rounds without a usable fixed id are picked at random.
function fixedAppIdFor(round: number, used: ReadonlySet<number>): number | undefined {
    const appId = config.PRICE_IS_NICE_FIXED_APP_IDS[round];
    return appId !== undefined && !used.has(appId) ? appId : undefined;
}

function needsRandomPick(rows: PuzzleRow[]): boolean {
    const used = new Set(rows.map((row) => row.steamAppId));
    return missingRounds(rows).some((round) => fixedAppIdFor(round, used) === undefined);
}

// Picks and stores the missing rounds. Insert first, as for scores: if another server process
// stored some of this date's rounds in the meantime, a unique index rejects our batch, and we
// re-read and pick only what is still missing.
async function completePuzzles(puzzleDate: string): Promise<PuzzleRow[]> {
    for (let attempt = 1; ; attempt++) {
        const rows = await findPuzzles(puzzleDate);
        const missing = missingRounds(rows);
        if (missing.length === 0) return rows;

        const picks = await pickRounds(missing, new Set(rows.map((row) => row.steamAppId)));
        // Store what was found even if it's not everything: the next attempt only needs the rest.
        const stored = picks.length === 0 || (await storeRounds(puzzleDate, picks));
        if (!stored && attempt >= MAX_STORE_ATTEMPTS) {
            throw new Error(`Puzzle insert kept conflicting after ${MAX_STORE_ATTEMPTS} attempts`);
        }
        // All or nothing per request: never serve a partial day.
        if (stored && picks.length < missing.length) {
            throw new PuzzleUnavailableError(`found ${picks.length} of the ${missing.length} games needed`);
        }
    }
}

// Inserts the picks in one transaction. false if another process won a race for one of these
// rounds or games (nothing of ours is stored then).
async function storeRounds(puzzleDate: string, picks: RoundPick[]): Promise<boolean> {
    const date = fromUtcDateString(puzzleDate);
    try {
        await prisma.$transaction(
            picks.map(({ round, game }) => prisma.priceIsNicePuzzle.create({ data: { puzzleDate: date, round, ...game } })),
        );
        return true;
    } catch (err: unknown) {
        const index = uniqueViolationIndex(err);
        if (index === DATE_ROUND_INDEX || index === DATE_APP_INDEX) return false;
        throw new Error(`Puzzle insert failed: ${describeError(err)}`);
    }
}

// A game for each missing round, or for as many as could be found. Never repeats a game in
// `used` (the date's stored games) or within the picks.
async function pickRounds(missing: number[], used: Set<number>): Promise<RoundPick[]> {
    const picks: RoundPick[] = [];
    const randomRounds: number[] = [];
    for (const round of missing) {
        const fixed = fixedAppIdFor(round, used);
        if (fixed === undefined) {
            randomRounds.push(round);
            continue;
        }
        picks.push({ round, game: await pickFixedGame(fixed) });
        used.add(fixed);
    }

    if (randomRounds.length > 0) {
        const apiKey = config.STEAM_API_KEY;
        if (apiKey === undefined) throw new PuzzleUnavailableError("STEAM_API_KEY is not set");
        const games = await pickRandomGames(apiKey, randomRounds.length, used);
        games.forEach((game, i) => picks.push({ round: randomRounds[i], game }));
    }
    return picks.sort((a, b) => a.round - b.round);
}

// Up to `count` different random games, trying at most MAX_CANDIDATES_PER_GAME candidates per
// game needed, CANDIDATE_CONCURRENCY at a time.
async function pickRandomGames(apiKey: string, count: number, used: ReadonlySet<number>): Promise<PickedGame[]> {
    const ids = await appIds(apiKey);
    if (ids.length === 0) throw new PuzzleUnavailableError("Steam app list is empty");

    const found: PickedGame[] = [];
    const tried = new Set(used);
    let budget = MAX_CANDIDATES_PER_GAME * count;
    let failure: unknown;

    const worker = async () => {
        while (found.length < count && budget > 0 && failure === undefined) {
            budget--;
            const appId = ids[randomInt(ids.length)];
            if (tried.has(appId)) continue;
            tried.add(appId);
            try {
                const details = await fetchAppDetails(appId);
                if (found.length >= count || details === null || isNsfw(details)) continue;
                const picked = toPickedGame(appId, details);
                if (picked !== null) found.push(picked);
            } catch (err: unknown) {
                failure ??= err; // stops the other workers too
            }
        }
    };
    await Promise.all(Array.from({ length: CANDIDATE_CONCURRENCY }, worker));

    if (found.length < count) {
        if (failure !== undefined) throw failure;
        if (found.length === 0) {
            throw new PuzzleUnavailableError(`no suitable game in ${MAX_CANDIDATES_PER_GAME * count} candidates`);
        }
    }
    return found;
}

// A fixed app id (demos): the NSFW filter is skipped, since someone chose the game on purpose,
// but it still needs a USD price, screenshots and a name to be playable.
async function pickFixedGame(appId: number): Promise<PickedGame> {
    const details = await fetchAppDetails(appId);
    if (details === null) throw new PuzzleUnavailableError(`fixed app ${appId} has no usable Steam listing`);
    const picked = toPickedGame(appId, details);
    if (picked === null) {
        throw new PuzzleUnavailableError(`fixed app ${appId} has no USD price, screenshots, or drawable name and description`);
    }
    return picked;
}

// The stored fields for a game, or null when it can't be a puzzle.
function toPickedGame(appId: number, details: SteamAppDetails): PickedGame | null {
    // US prices only (the request asks for cc=us). Free and unpriced games have no price_overview.
    const price = details.price_overview;
    if (price === undefined || price.currency !== "USD" || price.final <= 0) return null;
    if (!price.final_formatted.startsWith("$") || price.final_formatted.length > MAX_PRICE_FORMATTED_LENGTH) return null;

    // The player guesses from the screenshots, so a game without any is no puzzle.
    const screenshots = (details.screenshots ?? []).slice(0, MAX_SCREENSHOTS).map((s) => s.path_full);
    if (screenshots.length === 0) return null;

    const name = details.name.trim();
    if (name === "" || [...name].length > MAX_NAME_LENGTH) return null;

    // The client's fonts only draw Latin, Greek and Cyrillic (decision 63); checked on the strings
    // that get stored.
    const shortDescription = decodeHtmlEntities(details.short_description).trim();
    if (!nameIsDrawable(name) || !descriptionIsDrawable(shortDescription)) return null;

    return {
        steamAppId: appId,
        name,
        shortDescription,
        priceCents: price.final,
        priceFormatted: price.final_formatted,
        screenshots,
    };
}

async function appIds(apiKey: string): Promise<number[]> {
    if (appListCache !== undefined && Date.now() - appListCache.fetchedAt < APP_LIST_TTL_MS) {
        return appListCache.ids;
    }
    const ids = await fetchAppIds(apiKey);
    appListCache = { ids, fetchedAt: Date.now() };
    return ids;
}

function isNsfw(details: SteamAppDetails): boolean {
    const descriptorIds = details.content_descriptors?.ids ?? [];
    if (descriptorIds.some((id) => BLOCKED_DESCRIPTOR_IDS.has(id))) return true;

    const age = typeof details.required_age === "number"
        ? details.required_age
        : Number.parseInt(details.required_age ?? "0", 10); // "17+" parses as 17
    if (Number.isFinite(age) && age >= MIN_BLOCKED_AGE) return true;

    return (details.genres ?? []).some((genre) => BLOCKED_GENRES.has(genre.description.toLowerCase()));
}

// Steam's short descriptions contain HTML entities (&quot;, &amp;, ...). One pass, so "&amp;quot;"
// becomes "&quot;" rather than a quote.
const NAMED_ENTITIES: Record<string, string> = { quot: '"', amp: "&", apos: "'", lt: "<", gt: ">", nbsp: " " };

function decodeHtmlEntities(text: string): string {
    return text.replace(/&(#\d{1,7}|#x[0-9a-f]{1,6}|[a-z]+);/gi, (match, entity: string) => {
        if (entity[0] === "#") {
            const hex = entity[1] === "x" || entity[1] === "X";
            const code = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
            return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
        }
        return NAMED_ENTITIES[entity.toLowerCase()] ?? match;
    });
}
