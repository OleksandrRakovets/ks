declare global {
  namespace Cloudflare {
    interface GlobalProps {
      mainModule: typeof import('../src/MatchRoom')
      durableNamespaces: 'MatchRoom'
    }
  }
}

export {}
