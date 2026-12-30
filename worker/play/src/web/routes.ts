import { index, layout, route, type RouteConfig } from '@react-router/dev/routes'

const gameKeys = ['strila-v2', 'free-pyramid', 'free-pyramid-long', 'combined-pyramid', 'combined-pyramid-old']

export default [
  route('favicon.ico', 'routes/tech/favicon.ts'),
  route('apple-touch-icon.png', 'routes/tech/apple-touch-icon.ts'),
  route('apple-touch-icon-precomposed.png', 'routes/tech/apple-touch-icon-precomposed.ts'),
  route('site.webmanifest', 'routes/pwa/site-webmanifest.ts'),
  route('robots.txt', 'routes/tech/robots-txt.ts'),
  route('start/', 'routes/pwa/start.ts'),
  route('ui-preferences/theme/', 'routes/ui-preferences.ts'),
  route('api/sparring-matches/live-scores/', 'routes/sparring/matches/api-live-scores.ts'),
  // The organizer console is its own unlocalized layout tree, independent of Play's App Shell. It has no
  // `/en/` variant; the locale layout's `*` 404s that path.
  route('superadmin/', 'routes/superadmin/layout.tsx', [
    index('routes/superadmin/redirect.ts'),
    route('tournaments/', 'routes/superadmin/index.tsx'),
    route('tournaments/new/', 'routes/superadmin/tournaments/new.tsx'),
    route('tournaments/:tournamentId/', 'routes/superadmin/tournaments/detail.tsx'),
    route('tournaments/:tournamentId/qr/', 'routes/superadmin/tournaments/bracket-qr.tsx'),
    route('tournaments/:tournamentId/qr/:slotNumber/', 'routes/superadmin/tournaments/qr.tsx'),
  ]),
  route('en?', 'routes/layout-locale.tsx', [
    layout('routes/layout-wide.tsx', [
      route('tournaments/:tournamentId/:tab?/', 'routes/tournaments/detail.tsx'),
    ]),
    layout('routes/layout-base.tsx', [
      index('routes/index.tsx'),
      route('now/', 'routes/now.ts'),
      layout('routes/layout-app.tsx', [
        route('sparring/', 'routes/sparring/index.tsx'),
        route('sparring/setup/:gameKey/', 'routes/sparring/setup/route.tsx'),
        route('sparring/matches/', 'routes/sparring/matches/live.tsx'),
        route('sparring/matches/finished/:day?/', 'routes/sparring/matches/finished.tsx'),
        route('tournaments/', 'routes/tournaments/index.tsx'),
        route('tournaments/:tournamentId/participants/:participantId/', 'routes/tournaments/participant.tsx'),
      ]),
      route('sparring/match/strila-v2/:matchId/', 'routes/sparring/match/strila-v2-match.tsx'),
      route('sparring/match/strila-v2/:matchId/protocol/', 'routes/sparring/match/strila-v2-protocol.tsx'),
      route('sparring/match/free-pyramid/:matchId/', 'routes/sparring/match/free-pyramid-match.tsx'),
      route(
        'sparring/match/free-pyramid/:matchId/protocol/',
        'routes/sparring/match/free-pyramid-protocol.tsx',
      ),
      route('sparring/match/free-pyramid-long/:matchId/', 'routes/sparring/match/free-pyramid-long-match.tsx'),
      route(
        'sparring/match/free-pyramid-long/:matchId/protocol/',
        'routes/sparring/match/free-pyramid-long-protocol.tsx',
      ),
      route('sparring/match/combined-pyramid/:matchId/', 'routes/sparring/match/combined-pyramid-match.tsx'),
      route(
        'sparring/match/combined-pyramid/:matchId/protocol/',
        'routes/sparring/match/combined-pyramid-protocol.tsx',
      ),
      route(
        'sparring/match/combined-pyramid-old/:matchId/',
        'routes/sparring/match/combined-pyramid-old-match.tsx',
      ),
      route(
        'sparring/match/combined-pyramid-old/:matchId/protocol/',
        'routes/sparring/match/combined-pyramid-old-protocol.tsx',
      ),
      // Tournament Matches reuse each game's Match and Protocol modules under their own route IDs.
      ...gameKeys.flatMap((gameKey) => [
        route(
          `tournaments/:tournamentId/match/${gameKey}/:matchId/`,
          `routes/sparring/match/${gameKey}-match.tsx`,
          {
            id: `tournament-${gameKey}-match`,
          },
        ),
        route(
          `tournaments/:tournamentId/match/${gameKey}/:matchId/protocol/`,
          `routes/sparring/match/${gameKey}-protocol.tsx`,
          { id: `tournament-${gameKey}-protocol` },
        ),
      ]),
      route('top-secret/preview/', 'routes/preview/index.tsx'),
      route('top-secret/preview/ui/', 'routes/preview/ui.tsx'),
      route('top-secret/preview/coin/', 'routes/preview/coin.tsx'),
      route('*', 'routes/not-found.tsx'),
    ]),
  ]),
] satisfies RouteConfig
