import type { RequestHandler } from "express";
import { z } from "zod";
import { authenticateOptional } from "../auth/sessions.js";
import { HttpError } from "../errors.js";
import { requireGame } from "../games/lookup.js";
import { parseSlug } from "../games/slug.js";
import { toUtcDateString } from "../scores/dates.js";
import { allTimeRanked, dailyRanked, readPage, readPlayerEntry, type LeaderboardScope } from "./query.js";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const MAX_OFFSET = 1_000_000;

// Earliest date a MySQL DATE column can hold (as in score history).
const MIN_DATE = "1000-01-01";

// Same rules as the score history query: digits only for integers (never z.coerce.number()),
// a repeated parameter arrives as an array and fails the string check, unknown parameters are ignored.
const pageFields = {
    limit: z.string().regex(/^\d{1,3}$/).transform(Number).pipe(z.int().min(1).max(MAX_LIMIT)).optional(),
    offset: z.string().regex(/^\d{1,7}$/).transform(Number).pipe(z.int().min(0).max(MAX_OFFSET)).optional(),
};
const allTimeQuerySchema = z.object(pageFields);
const dailyQuerySchema = z.object({
    ...pageFields,
    // YYYY-MM-DD strings have a fixed width, so comparing them as strings compares the dates.
    puzzleDate: z.iso.date().refine((value) => value >= MIN_DATE),
});

const QUERY_ERRORS = new Map([
    ["limit", { code: "invalid_limit", message: `limit must be an integer from 1 to ${MAX_LIMIT}` }],
    ["offset", { code: "invalid_offset", message: `offset must be an integer from 0 to ${MAX_OFFSET}` }],
    ["puzzleDate", { code: "invalid_puzzle_date", message: `puzzleDate must be a date from ${MIN_DATE} onward, in YYYY-MM-DD format` }],
]);

function parseQuery<T>(schema: z.ZodType<T>, query: unknown): T {
    const parsed = schema.safeParse(query);
    if (!parsed.success) {
        const field = parsed.error.issues[0]?.path[0];
        const fieldError = typeof field === "string" ? QUERY_ERRORS.get(field) : undefined;
        if (fieldError) {
            throw new HttpError(400, fieldError.code, fieldError.message);
        }
        // req.query is always an object, so every issue should belong to a known parameter.
        throw new Error("Unexpected leaderboard query validation issue");
    }
    return parsed.data;
}

// Daily board for one game and puzzle date. Guests can read it; a logged-in player also gets
// their own entry in `me` (null if they have no score on this board).
export const getDailyLeaderboard: RequestHandler = async (req, res) => {
    const session = await authenticateOptional(req, res);
    const slug = parseSlug(req.params.slug);
    const { limit = DEFAULT_LIMIT, offset = 0, puzzleDate } = parseQuery(dailyQuerySchema, req.query);
    // Any past date is fine; a future date can't have scores, so it's a client bug worth reporting.
    if (puzzleDate > toUtcDateString(new Date())) {
        throw new HttpError(400, "puzzle_date_in_future", "puzzleDate can't be after today's date (UTC)");
    }
    const game = await requireGame(slug);

    const scope: LeaderboardScope = { gameId: game.id, formulaVersion: game.currentFormulaVersion };
    const ranked = dailyRanked(scope, puzzleDate);
    const page = await readPage(ranked, limit, offset);
    const me = session === null ? null : await readPlayerEntry(ranked, session.user.id);

    // Changes with every submission, and `me` is per-player: never reuse a stored copy.
    res.set("Cache-Control", "no-store");
    res.json({ game: game.slug, formulaVersion: scope.formulaVersion, puzzleDate, ...page, me });
};

// All-time board for one game: each player's best single day, for the current formula version.
export const getAllTimeLeaderboard: RequestHandler = async (req, res) => {
    const session = await authenticateOptional(req, res);
    const slug = parseSlug(req.params.slug);
    const { limit = DEFAULT_LIMIT, offset = 0 } = parseQuery(allTimeQuerySchema, req.query);
    const game = await requireGame(slug);

    const scope: LeaderboardScope = { gameId: game.id, formulaVersion: game.currentFormulaVersion };
    const ranked = allTimeRanked(scope);
    const page = await readPage(ranked, limit, offset);
    const me = session === null ? null : await readPlayerEntry(ranked, session.user.id);

    res.set("Cache-Control", "no-store");
    res.json({ game: game.slug, formulaVersion: scope.formulaVersion, ...page, me });
};
