interface AudioTrack {
  close(): void
  setMuted(muted: boolean): Promise<void>
}

interface RemoteUser {
  audioTrack?: { play(): void }
}

interface RtcClient {
  on(event: 'user-published' | 'user-unpublished', listener: (user: RemoteUser, type: string) => void): void
  on(event: 'user-left', listener: () => void): void
  on(event: 'connection-state-change', listener: (state: string) => void): void
  on(event: 'token-privilege-did-expire', listener: () => void): void
  subscribe(user: RemoteUser, type: 'audio'): Promise<void>
  join(appId: string, room: string, token: string, uid: number): Promise<unknown>
  publish(track: AudioTrack): Promise<void>
  leave(): Promise<void>
}

interface AgoraSdk {
  createClient(config: { mode: 'rtc'; codec: 'vp8' }): RtcClient
  createMicrophoneAudioTrack(): Promise<AudioTrack>
}

let loading: Promise<AgoraSdk> | undefined

export function loadDriverRtc(): Promise<AgoraSdk> {
  if (!loading) {
    loading = new Promise<AgoraSdk>((resolve, reject) => {
      const script = document.createElement('script')
      script.src = import.meta.env.BASE_URL + 'AgoraRTC_N-4.24.0.js'
      script.onload = () => {
        const sdk = (window as Window & { AgoraRTC?: AgoraSdk }).AgoraRTC
        if (sdk) resolve(sdk)
        else reject(new Error('声网通话组件加载失败'))
      }
      script.onerror = () => { script.remove(); reject(new Error('声网通话组件加载失败')) }
      document.head.appendChild(script)
    }).catch(error => { loading = undefined; throw error })
  }
  return loading
}
