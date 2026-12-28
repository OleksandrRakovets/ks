import m0000 from './20260927094711_init/migration.sql'
import m0001 from './20261009212450_discarded-matches/migration.sql'
import m0002 from './20261228204913_tournament-id/migration.sql'

export default {
  migrations: {
    '20260927094711_init': m0000,
    '20261009212450_discarded-matches': m0001,
    '20261228204913_tournament-id': m0002,
  },
}
