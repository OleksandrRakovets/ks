declare global {
  namespace Cloudflare {
    interface GlobalProps {
      mainModule: typeof import('./test-worker')
      durableNamespaces: 'MatchRoom' | 'TournamentLive'
    }
  }
}

export {}
