-- AlterTable
ALTER TABLE `games` ADD COLUMN `current_formula_version` INTEGER UNSIGNED NOT NULL DEFAULT 1;

-- CreateIndex
CREATE INDEX `scores_game_id_formula_version_puzzle_date_score_created_at_idx` ON `scores`(`game_id`, `formula_version`, `puzzle_date`, `score` DESC, `created_at`);
