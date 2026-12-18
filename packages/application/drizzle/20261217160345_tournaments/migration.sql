CREATE TABLE `tournament_entrants` (
	`entrant_id` text PRIMARY KEY,
	`tournament_id` text NOT NULL,
	`display_name` text NOT NULL,
	`member_names_json` text NOT NULL,
	`seed_order` integer NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_tournament_entrants_tournament_id_tournaments_tournament_id_fk` FOREIGN KEY (`tournament_id`) REFERENCES `tournaments`(`tournament_id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `tournament_matches` (
	`tournament_id` text NOT NULL,
	`slot_number` integer NOT NULL,
	`table_label` text,
	`live_match_id` text UNIQUE,
	`result_source` text,
	`winner_side` text,
	`frames_won_a` integer,
	`frames_won_b` integer,
	`manual_frames_json` text,
	`target_frames_override` integer,
	`frame_targets_override_json` text,
	`started_at` integer,
	`ended_at` integer,
	`updated_at` integer NOT NULL,
	CONSTRAINT `tournament_matches_pk` PRIMARY KEY(`tournament_id`, `slot_number`),
	CONSTRAINT `fk_tournament_matches_tournament_id_tournaments_tournament_id_fk` FOREIGN KEY (`tournament_id`) REFERENCES `tournaments`(`tournament_id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `tournaments` (
	`tournament_id` text PRIMARY KEY,
	`revision` integer DEFAULT 0 NOT NULL,
	`title` text NOT NULL,
	`game_key` text NOT NULL,
	`entrant_mode` text NOT NULL,
	`bracket_format` text NOT NULL,
	`status` text NOT NULL,
	`default_frame_target_points` integer NOT NULL,
	`round_targets_json` text NOT NULL,
	`game_configuration_json` text,
	`draw_seeds_json` text,
	`created_at` integer NOT NULL,
	`started_at` integer,
	`ended_at` integer
);
--> statement-breakpoint
CREATE INDEX `tournament_entrants_seed_idx` ON `tournament_entrants` (`tournament_id`,`seed_order`);--> statement-breakpoint
CREATE INDEX `tournaments_status_created_id_idx` ON `tournaments` (`status`,`created_at`,`tournament_id`);