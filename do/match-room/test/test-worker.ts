/**
 * Test-only Worker entry for this workspace's Workerd integration tests; nothing deploys it.
 *
 * It exports both Durable Objects the way Play's Worker does (`worker/play/src/index.ts`), so the
 * loopback `exports` namespaces resolve: MatchRoom publishes to TournamentLive through them.
 */

export { TournamentLive } from '@ks/tournament-live'

export { MatchRoom } from '../src/MatchRoom'
