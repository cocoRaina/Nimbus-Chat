import { Haptics, ImpactStyle } from '@capacitor/haptics'

// Haptics swallow errors silently — on web / dev / cameraless emulators
// the plugin throws and we'd rather drop the buzz than the click.
export const buzz = (style: ImpactStyle = ImpactStyle.Light) => {
  void Haptics.impact({ style }).catch(() => {})
}
