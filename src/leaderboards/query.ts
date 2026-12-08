import { z } from "zod";
import { prisma } from "../db.js";
import { describeError } from "../errors.js";
import { Prisma } from "../generated/prisma/client.js";
import { toUtcDateString } from "../scores/dates.js";

// Leaderboard queries use raw SQL because ranking needs MySQL window functions (RANK,
// ROW_NUMBER), which Prisma's query API can't express. Values are always passed through
// Prisma.sql placeholders, never concatenated into the SQL text.
//
// Each board is built from a "ranked" query that returns one row per player with the columns
//   id, user_id, score, puzzle_date, created_at, player_rank
// ("rank" is a reserved word in MySQL 8). Pages and the caller's own entry are both read from it,
// so a player's rank is computed the same way in both.
//
// Ranking (decision 23): equal scores share a rank and the next rank is skipped (1, 2, 2, 4).
// Within a tie, the earlier submission is listed first; the score id only makes the order total,
// so pages never overlap or skip rows while the board is unchanged.

export interface LeaderboardScope {
    gameId: number;
    formulaVersion: number;
}

// One row per player: their score for that puzzle date.
// Served by the index (game_id, formula_version, puzzle_date, score DESC, created_at).
export function dailyRanked(scope: LeaderboardScope, puzzleDate: string): Prisma.Sql {
    return Prisma.sql`
        SELECT s.id, s.user_id, s.score, s.puzzle_date, s.created_at,
               RANK() OVER (ORDER BY s.score DESC) AS player_rank
        FROM scores s
        WHERE s.game_id = ${scope.gameId}
          AND s.formula_version = ${scope.formulaVersion}
          AND s.puzzle_date = ${puzzleDate}`;
}

// One row per player: their best single day. When a player has the same best score on several
// days, the earliest submission counts (it was reached first), consistent with the tie order.
export function allTimeRanked(scope: LeaderboardScope): Prisma.Sql {
    return Prisma.sql`
        SELECT best.id, best.user_id, best.score, best.puzzle_date, best.created_at,
               RANK() OVER (ORDER BY best.score DESC) AS player_rank
        FROM (
            SELECT s.id, s.user_id, s.score, s.puzzle_date, s.created_at,
                   ROW_NUMBER() OVER (
                       PARTITION BY s.user_id ORDER BY s.score DESC, s.created_at ASC, s.id ASC
                   ) AS nth_best
            FROM scores s
            WHERE s.game_id = ${scope.gameId}
              AND s.formula_version = ${scope.formulaVersion}
        ) best
        WHERE best.nth_best = 1`;
}

// Types as returned by the MariaDB adapter are checked rather than assumed. In raw queries it
// returns BIGINT (RANK()) and INT UNSIGNED (score) columns as bigint, measured on 7.10.1; Prisma's
// own queries map score to a number. Both values are far below 2^53, so Number() is exact.
// An unexpected shape is a server bug (logged 500).
const integerColumn = z.union([z.bigint(), z.number()]).transform(Number).pipe(z.int());
const entryRowSchema = z.object({
    player_rank: integerColumn.pipe(z.int().min(1)),
    score: integerColumn,
    puzzle_date: z.date(),
    created_at: z.date(),
    display_name: z.string(),
    discriminator: z.int(),
});
type EntryRow = z.infer<typeof entryRowSchema>;

function parseRows(rows: unknown): EntryRow[] {
    const parsed = z.array(entryRowSchema).safeParse(rows);
    if (!parsed.success) {
        throw new Error("Unexpected leaderboard row shape from the database");
    }
    return parsed.data;
}

// Built field by field, like every response object: no user or score ids.
function entryResponse(row: EntryRow) {
    return {
        rank: row.player_rank,
        player: { displayName: row.display_name, discriminator: row.discriminator },
        score: row.score,
        puzzleDate: toUtcDateString(row.puzzle_date),
        submittedAt: row.created_at.toISOString(),
    };
}
export type LeaderboardEntry = ReturnType<typeof entryResponse>;

// One page of the board in rank order. Fetches one extra row to tell whether a next page
// exists, without a COUNT query.
export async function readPage(
    ranked: Prisma.Sql,
    limit: number,
    offset: number,
): Promise<{ entries: LeaderboardEntry[]; nextOffset: number | null }> {
    const rows = await prisma
        .$queryRaw<unknown[]>(Prisma.sql`
            SELECT ranked.player_rank, ranked.score, ranked.puzzle_date, ranked.created_at,
                   u.display_name, u.discriminator
            FROM (${ranked}) ranked
            JOIN users u ON u.id = ranked.user_id
            ORDER BY ranked.score DESC, ranked.created_at ASC, ranked.id ASC
            LIMIT ${limit + 1} OFFSET ${offset}`)
        .catch((err: unknown) => {
            throw new Error(`Leaderboard page query failed: ${describeError(err)}`);
        });

    const parsed = parseRows(rows);
    const hasMore = parsed.length > limit;
    const page = hasMore ? parsed.slice(0, limit) : parsed;
    return { entries: page.map(entryResponse), nextOffset: hasMore ? offset + limit : null };
}

// The given player's entry on the board, or null if they have no score on it.
export async function readPlayerEntry(ranked: Prisma.Sql, userId: number): Promise<LeaderboardEntry | null> {
    const rows = await prisma
        .$queryRaw<unknown[]>(Prisma.sql`
            SELECT ranked.player_rank, ranked.score, ranked.puzzle_date, ranked.created_at,
                   u.display_name, u.discriminator
            FROM (${ranked}) ranked
            JOIN users u ON u.id = ranked.user_id
            WHERE ranked.user_id = ${userId}`)
        .catch((err: unknown) => {
            throw new Error(`Leaderboard player query failed: ${describeError(err)}`);
        });

    const [row] = parseRows(rows);
    return row === undefined ? null : entryResponse(row);
}
