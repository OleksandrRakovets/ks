CREATE TABLE `tournament_match_results` (
	`match_id` text PRIMARY KEY,
	`ended_at` integer NOT NULL,
	`final_score_json` text NOT NULL,
	CONSTRAINT `fk_tournament_match_results_match_id_tournament_matches_match_id_fk` FOREIGN KEY (`match_id`) REFERENCES `tournament_matches`(`match_id`)
);
--> statement-breakpoint
CREATE TABLE `tournament_matches` (
	`match_id` text PRIMARY KEY,
	`tournament_id` text NOT NULL,
	`slot_number` integer NOT NULL,
	`game_key` text NOT NULL,
	`seat_a_participant_id` text NOT NULL,
	`seat_b_participant_id` text NOT NULL,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_tournament_matches_tournament_id_tournaments_tournament_id_fk` FOREIGN KEY (`tournament_id`) REFERENCES `tournaments`(`tournament_id`),
	CONSTRAINT `fk_tournament_matches_seat_a_participant_id_tournament_participants_participant_id_fk` FOREIGN KEY (`seat_a_participant_id`) REFERENCES `tournament_participants`(`participant_id`),
	CONSTRAINT `fk_tournament_matches_seat_b_participant_id_tournament_participants_participant_id_fk` FOREIGN KEY (`seat_b_participant_id`) REFERENCES `tournament_participants`(`participant_id`),
	CONSTRAINT "tournament_matches_distinct_seats" CHECK("seat_a_participant_id" != "seat_b_participant_id")
);
--> statement-breakpoint
-- Abort, undoing this migration, while a slot links a Match: nothing is copied, so the link would lead
-- to no Tournament Match. Discard that Match or clear the slot's result first.
CREATE TABLE `migration_guard` (`no_slot_links_a_match` integer NOT NULL CHECK(`no_slot_links_a_match`));
--> statement-breakpoint
INSERT INTO `migration_guard` SELECT count(*) = 0 FROM `tournament_slots` WHERE `live_match_id` IS NOT NULL;
--> statement-breakpoint
DROP TABLE `migration_guard`;
