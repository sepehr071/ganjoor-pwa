import { useCallback, useEffect, useRef, useState } from 'preact/hooks'
import { useLocation } from 'preact-iso'
import { getPoem } from '../api.js'
import { Icon } from '../components/Icon.jsx'
import { Empty, ErrorState, Loading } from '../components/Status.jsx'
import { url } from '../lib/base.js'
import { dailyPoemById } from '../lib/dailyPoems.js'
import { useAsync, useOnline, useTitle } from '../lib/hooks.js'
import { stop } from '../lib/player.js'
import { voicePoemContext, voiceTokenUrl } from '../lib/voice.js'
import { createVoiceTools } from '../lib/voiceTools.js'
import '../styles/voice.css'

const TITLE = 'گفت\u200cوگوی صوتی'
const CONNECTION_ERROR = 'اتصال به همراه صوتی برقرار نشد. کمی بعد دوباره امتحان کنید.'
const MESSAGES = {
  connecting: 'در حال اتصال…',
  listening: 'نوبت شماست. صحبت کنید.',
  speaking: 'دستیار دارد پاسخ می\u200cدهد.',
  ending: 'در حال پایان تماس…',
}

async function getSessionAuth(signal) {
  const response = await fetch(voiceTokenUrl, {
    method: 'POST',
    signal,
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
  })
  if (!response.ok) throw Object.assign(new Error(), { status: response.status })
  const { token, signedUrl } = await response.json()
  if (typeof signedUrl === 'string') {
    const relay = new URL(signedUrl)
    const relayOrigin = new URL(voiceTokenUrl).origin.replace(/^https:/, 'wss:')
    const direct = relay.origin === 'wss://api.elevenlabs.io' && relay.pathname === '/v1/convai/conversation'
    if (relay.protocol === 'wss:' && (relay.origin === relayOrigin || direct) && !relay.username && !relay.password && !relay.hash) {
      return { signedUrl, connectionType: 'websocket' }
    }
  }
  if (typeof token === 'string' && token.trim()) return { conversationToken: token, connectionType: 'webrtc' }
  throw new Error()
}

function errorText(error) {
  if (error?.status === 429) return 'همراه صوتی فعلاً به سقف تماس رسیده است. کمی بعد امتحان کنید.'
  if (error?.name === 'NotAllowedError') return 'برای گفت\u200cوگو، دسترسی به میکروفون را فعال کنید.'
  if (error?.name === 'NotFoundError') return 'میکروفون پیدا نشد. اتصال میکروفون را بررسی کنید.'
  if (error?.name === 'NotReadableError') return 'میکروفون در دسترس نیست. اگر برنامهٔ دیگری از آن استفاده می\u200cکند، آن را ببندید.'
  return CONNECTION_ERROR
}

async function closeSession(call) {
  const session = call.session
  call.session = null
  await session?.endSession().catch(() => {})
}

function VoiceCall({ context }) {
  const [status, setStatus] = useState('idle')
  const [error, setError] = useState('')
  const [results, setResults] = useState([])
  const [turns, setTurns] = useState([])
  const online = useOnline()
  const currentCall = useRef(null)
  const canUseMic = Boolean(navigator.mediaDevices?.getUserMedia)
  const active = status !== 'idle'

  const end = useCallback(async () => {
    const call = currentCall.current
    if (!call || call.abort.signal.aborted) return
    call.abort.abort()
    setStatus('ending')
    await closeSession(call)
    await call.opening
    if (currentCall.current !== call) return
    currentCall.current = null
    setStatus('idle')
  }, [])

  useEffect(() => {
    const leave = () => { void end() }
    const onVisibility = () => { if (document.hidden) leave() }
    document.addEventListener('visibilitychange', onVisibility)
    addEventListener('pagehide', leave)
    addEventListener('offline', leave)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      removeEventListener('pagehide', leave)
      removeEventListener('offline', leave)
      const call = currentCall.current
      currentCall.current = null
      if (!call) return
      call.abort.abort()
      void closeSession(call)
    }
  }, [end])

  function start() {
    if (!online || !canUseMic || currentCall.current || document.hidden) return

    const call = { abort: new AbortController(), session: null, opening: null }
    currentCall.current = call
    setResults([])
    setTurns([])
    setError('')
    setStatus('connecting')
    const isCurrent = () => currentCall.current === call && !call.abort.signal.aborted
    const done = (message = '') => {
      if (!isCurrent()) return
      call.abort.abort()
      currentCall.current = null
      setError(message)
      setStatus('idle')
    }

    call.opening = (async () => {
      try {
        const sessionAuth = await getSessionAuth(call.abort.signal)
        const { Conversation } = await import('@elevenlabs/client')
        if (!isCurrent()) return
        stop()
        call.session = await Conversation.startSession({
          ...sessionAuth,
          useWakeLock: false,
          clientTools: createVoiceTools({
            signal: call.abort.signal,
            onResults: (poems) => {
              if (isCurrent()) setResults((previous) => [
                ...poems, ...previous.filter(({ id }) => !poems.some((poem) => poem.id === id)),
              ].slice(0, 12))
            },
          }),
          onMessage: ({ role, message, event_id, response_id }) => {
            if (!isCurrent() || !message?.trim()) return
            const key = role + ':' + (response_id ?? event_id)
            setTurns((previous) => [...previous.filter((turn) => turn.key !== key),
              { key, role, text: message.slice(0, 4000) }].slice(-30))
          },
          onAgentResponseCorrection: ({ event_id, response_id, corrected_agent_response }) => {
            if (!isCurrent()) return
            const key = 'agent:' + (response_id ?? event_id)
            setTurns((previous) => previous.map((turn) => turn.key === key
              ? { ...turn, text: corrected_agent_response.slice(0, 4000) } : turn).filter((turn) => turn.text))
          },
          onConnect: () => { if (isCurrent()) setStatus((state) => state === 'connecting' ? 'listening' : state) },
          onModeChange: ({ mode }) => { if (isCurrent()) setStatus(mode) },
          onDisconnect: ({ reason }) => { done(reason === 'error' ? CONNECTION_ERROR : '') },
          onError: () => {
            if (!isCurrent()) return
            setError(CONNECTION_ERROR)
            void end()
          },
        })
        if (!isCurrent()) {
          await closeSession(call)
          return
        }
        if (context) {
          call.session.sendContextualUpdate(
            'کاربر در بیت دربارهٔ شعر زیر پرسش دارد. این داده از گنجور است. به آن به چشم متن مرجع نگاه کن و برای پاسخ بعدی از آن استفاده کن.\n' +
            'عنوان: ' + context.poem_title + '\nبیت منتخب:\n' + context.focus_couplet + '\nمتن در دسترس:\n' + context.poem_text,
          )
        }
      } catch (error) {
        done(errorText(error))
        await closeSession(call)
      }
    })()
  }

  return (
    <section class="card voice-controls" data-state={status} aria-label={TITLE}>
      <div class="voice-stage">
        <div class="voice-orb" aria-hidden="true">
          <div class="voice-orb-core">
            {status === 'speaking' ? (
              <div class="voice-wave"><span /><span /><span /><span /><span /></div>
            ) : <Icon name="mic" size={32} />}
          </div>
        </div>
        <p class="voice-status" role="status">{MESSAGES[status] || (context ? 'دربارهٔ این بیت بپرسید' : 'کدام شعر را در ذهن دارید؟')}</p>
      </div>
      {active ? (
        <button class="btn" type="button" disabled={status === 'ending'} onClick={end}>
          <Icon name="close" size={18} />{status === 'connecting' ? 'لغو اتصال' : 'پایان گفت\u200cوگو'}
        </button>
      ) : (
        <button class="btn primary" type="button" disabled={!online || !canUseMic} onClick={start} aria-describedby="voice-guide">
          <Icon name="mic" size={19} />{'شروع گفت\u200cوگو'}
        </button>
      )}
      {!online && <p>{'برای گفت\u200cوگوی صوتی به اینترنت وصل شوید.'}</p>}
      {!canUseMic && <p>میکروفون در این مرورگر در دسترس نیست.</p>}
      {error && <p role="alert">{error}</p>}
      {!active && <p id="voice-guide" class="voice-guide muted">
        {context ? 'پس از اتصال بپرسید «شاعر در این بیت چه می\u200cگوید؟»' :
          'پس از اتصال بگویید «بیت امروز را بخوان» یا چند کلمه از شعری را که دنبالش هستید بگویید.'}
      </p>}
      {results.length > 0 && <section class="voice-notes" aria-labelledby="voice-results">
        <h2 id="voice-results">{'شعرهای این گفت\u200cوگو'}</h2>
        {active && <p class="muted">{'با باز کردن شعر، گفت\u200cوگو پایان می\u200cیابد.'}</p>}
        <ul class="voice-links">{results.map(({ id, title }) => <li key={id}>
          <a href={url('/poem/' + id)}><Icon name="literary" size={18} />{title}</a>
        </li>)}</ul>
      </section>}
      {(active || turns.length > 0) && <details class="voice-notes">
        <summary>{'متن گفت\u200cوگو'}</summary>
        {turns.length ? <ol class="voice-turns">{turns.map(({ key, role, text }) =>
          <li key={key}><strong>{role === 'user' ? 'شما' : 'دستیار'}</strong><p dir="auto">{text}</p></li>,
        )}</ol> : <p class="muted">{'پس از شروع صحبت، متن اینجا نمایش داده می\u200cشود.'}</p>}
      </details>}
    </section>
  )
}

function VoicePoem({ id, fromWidget, couplet }) {
  const { data: poem, error, loading, retry } = useAsync(
    (signal) => fromWidget ? dailyPoemById(id) : getPoem(id, { signal }),
    [id, fromWidget],
  )
  const context = poem && voicePoemContext(poem, fromWidget, couplet)

  if (loading) return <Loading label="در حال بارگیری شعر" />
  if (error) return <ErrorState error={error} onRetry={retry} />
  if (!context) return <Empty>{'متن شعر برای گفت\u200cوگو در دسترس نیست.'}</Empty>

  return <>
    <figure class="folio voice-folio">
      <blockquote>{context.focus_couplet}</blockquote>
      <figcaption><a href={url('/poem/' + id)}>{context.poem_title}</a></figcaption>
    </figure>
    <VoiceCall context={context} />
  </>
}

export default function Voice({ id }) {
  const { query } = useLocation()
  const fromWidget = query.widget === '1'
  const title = id ? TITLE : 'دستیار هوشمند'
  useTitle(title)
  if (id && !/^[1-9]\d*$/.test(id)) return <Empty>شناسهٔ شعر معتبر نیست.</Empty>
  return (
    <article class="voice-page">
      <header class="row voice-heading">
        <a class="icon-btn" href={url(id ? '/poem/' + id : '/')} aria-label={id ? 'بازگشت به شعر' : 'بازگشت به خانه'}>
          <Icon name="chevron" />
        </a>
        <h1>{title}</h1>
      </header>
      {id ? <VoicePoem key={[id, fromWidget, query.couplet].join(':')} id={id} fromWidget={fromWidget} couplet={query.couplet} /> : <VoiceCall />}
    </article>
  )
}
