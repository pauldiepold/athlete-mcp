// @ts-check
import withNuxt from './.nuxt/eslint.config.mjs'

export default withNuxt(
  {
    ignores: ['.claude/**', 'archive/**', 'garmin-data/**', 'shared/worker-configuration.d.ts'],
  },
)
