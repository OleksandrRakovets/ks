ALTER TABLE `tournament_entrants` RENAME TO `tournament_participants`;--> statement-breakpoint
ALTER TABLE `tournament_participants` RENAME COLUMN `entrant_id` TO `participant_id`;--> statement-breakpoint
ALTER TABLE `tournaments` RENAME COLUMN `entrant_mode` TO `participant_mode`;--> statement-breakpoint
DROP INDEX IF EXISTS `tournament_entrants_seed_idx`;--> statement-breakpoint
CREATE INDEX `tournament_participants_seed_idx` ON `tournament_participants` (`tournament_id`,`seed_order`);