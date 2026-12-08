-- Three Price Is Nice games per date. Existing rows (one game per date) become round 0, so a date
-- that was already played keeps its game as the first of the day; the missing rounds are picked
-- on the next request.

-- AlterTable: the default only fills existing rows; the server always sets the round.
ALTER TABLE `price_is_nice_puzzles` ADD COLUMN `round` TINYINT UNSIGNED NOT NULL DEFAULT 0;
ALTER TABLE `price_is_nice_puzzles` ALTER COLUMN `round` DROP DEFAULT;

-- CreateIndex (before dropping the old one, so puzzle_date stays indexed throughout)
CREATE UNIQUE INDEX `price_is_nice_puzzles_puzzle_date_round_key` ON `price_is_nice_puzzles`(`puzzle_date`, `round`);

-- CreateIndex
CREATE UNIQUE INDEX `price_is_nice_puzzles_puzzle_date_steam_app_id_key` ON `price_is_nice_puzzles`(`puzzle_date`, `steam_app_id`);

-- DropIndex
DROP INDEX `price_is_nice_puzzles_puzzle_date_key` ON `price_is_nice_puzzles`;
