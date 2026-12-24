declare global {
  namespace Cloudflare {
    interface GlobalProps {
      mainModule: typeof import('./worker')
      durableNamespaces: 'MatchRoom' | 'TournamentLive'
    }
  }
}

export {}
