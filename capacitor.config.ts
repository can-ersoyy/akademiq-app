import type { CapacitorConfig } from '@capacitor/cli'
const config: CapacitorConfig = { appId: 'app.akademiq', appName: 'akademiq', webDir: 'dist', backgroundColor: '#e6ebf2',
  plugins: {
    // Updates come only from akademiq.app (src/lib/update.ts). Nothing is sent to the makers of the plugin.
    CapacitorUpdater: { autoUpdate: 'off', updateUrl: '', statsUrl: '', channelUrl: '', appReadyTimeout: 20000, autoDeleteFailed: true, autoDeletePrevious: true, resetWhenUpdate: true },
  },
}
export default config
