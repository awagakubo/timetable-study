import { useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import type { User } from '@supabase/supabase-js'
import { supabase } from './lib/supabaseClient'
import type { Session } from './types'

type FormStatus = { type: 'success' | 'error'; message: string }

const fallbackStart = import.meta.env.VITE_EVENT_START ?? '2025-09-26T12:30:00+09:00'
const rawSessionCount = Number.parseInt(import.meta.env.VITE_EVENT_SESSION_COUNT ?? '5', 10)
const sessionCount = Number.isNaN(rawSessionCount) ? 5 : rawSessionCount
const rawSessionDuration = Number.parseInt(import.meta.env.VITE_EVENT_SESSION_DURATION ?? '40', 10)
const sessionDurationMinutes = Number.isNaN(rawSessionDuration) ? 40 : rawSessionDuration

const allowedEditors = new Set(
  (import.meta.env.VITE_ALLOWED_EDITOR_EMAILS ?? '')
    .split(',')
    .map((email: string) => email.trim().toLowerCase())
    .filter(Boolean),
)

const defaultSessions: Session[] = Array.from({ length: sessionCount }, (_, index) => {
  const start = new Date(fallbackStart)
  start.setMinutes(start.getMinutes() + index * sessionDurationMinutes)
  const end = new Date(start)
  end.setMinutes(end.getMinutes() + sessionDurationMinutes)

  return {
    id: `local-${index}`,
    title: `未定セッション ${index + 1}`,
    speaker: '調整中',
    start_time: start.toISOString(),
    end_time: end.toISOString(),
  }
})

const timeFormatter = new Intl.DateTimeFormat('ja-JP', {
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Asia/Tokyo',
})

const toLocalDateTimeInput = (value: string) => {
  if (!value) return ''
  const hasTimeZone = /([zZ]|[+-]\d{2}:?\d{2})$/.test(value)
  if (!hasTimeZone) {
    return value.slice(0, 16)
  }
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value.slice(0, 16)
  const tzOffset = date.getTimezoneOffset()
  const local = new Date(date.getTime() - tzOffset * 60_000)
  return local.toISOString().slice(0, 16)
}

const toISOStringWithTimezone = (value: FormDataEntryValue | null) => {
  if (typeof value !== 'string' || value.trim() === '') return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toISOString()
}

function App() {
  const client = supabase
  const [user, setUser] = useState<User | null>(null)
  const [sessions, setSessions] = useState<Session[]>([])
  const [loadingSessions, setLoadingSessions] = useState(true)
  const [error, setError] = useState('')
  const [status, setStatus] = useState<FormStatus | null>(null)
  const [loginEmail, setLoginEmail] = useState('')
  const [loginState, setLoginState] = useState<'idle' | 'sending' | 'sent'>('idle')
  const [savingId, setSavingId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)

  const isSupabaseReady = Boolean(client)

  const displayedSessions = sessions.length > 0 ? sessions : defaultSessions

  const isEditor = useMemo(() => {
    if (!user?.email) return false
    return allowedEditors.has(user.email.toLowerCase())
  }, [user?.email])

  const fetchSessions = async (): Promise<string | null> => {
    if (!client) {
      setLoadingSessions(false)
      return 'Supabase 未設定のため、ダミーデータを表示しています。'
    }

    setLoadingSessions(true)
    setError('')

    const { data, error: queryError } = await client
      .from('sessions')
      .select('*')
      .order('start_time', { ascending: true })

    if (queryError) {
      setError(queryError.message)
      setLoadingSessions(false)
      return queryError.message
    }

    if (data) {
      setSessions(
        data.map((session) => ({
          id: session.id,
          title: session.title ?? '',
          speaker: session.speaker ?? '',
          start_time: session.start_time,
          end_time: session.end_time,
        })),
      )
    }

    setLoadingSessions(false)
    return null
  }

  useEffect(() => {
    if (!client) {
      setLoadingSessions(false)
      return
    }

    const init = async () => {
      const [{ data: userResult }, fetchError] = await Promise.all([
        client.auth.getUser(),
        fetchSessions(),
      ])

      if (userResult?.user) {
        setUser(userResult.user)
      }

      if (fetchError) {
        setError(fetchError)
      }
    }

    const authSubscription = client.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null)
    })

    const channel = client
      .channel('sessions-updates')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'sessions' }, () => {
        fetchSessions()
      })
      .subscribe()

    init()

    return () => {
      authSubscription.data.subscription.unsubscribe()
      channel.unsubscribe()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleSendMagicLink = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!client) return

    setLoginState('sending')
    setStatus(null)

    const { error: signInError } = await client.auth.signInWithOtp({
      email: loginEmail,
      options: {
        emailRedirectTo: import.meta.env.VITE_SUPABASE_REDIRECT_URL ?? window.location.origin,
      },
    })

    if (signInError) {
      setStatus({ type: 'error', message: signInError.message })
      setLoginState('idle')
      return
    }

    setLoginState('sent')
    setStatus({ type: 'success', message: 'メールを送信しました。受信したリンクからログインしてください。' })
  }

  const handleSignOut = async () => {
    if (!client) return
    await client.auth.signOut()
    setStatus({ type: 'success', message: 'サインアウトしました。' })
  }

  const handleUpdateSession = async (event: FormEvent<HTMLFormElement>, sessionId: string) => {
    event.preventDefault()
    if (!client) return

    const formData = new FormData(event.currentTarget)
    const payload = {
      title: String(formData.get('title') ?? ''),
      speaker: String(formData.get('speaker') ?? ''),
      start_time: toISOStringWithTimezone(formData.get('start_time')),
      end_time: toISOStringWithTimezone(formData.get('end_time')),
    }

    setSavingId(sessionId)
    setStatus(null)

    const { error: updateError } = await client
      .from('sessions')
      .update(payload)
      .eq('id', sessionId)

    if (updateError) {
      setStatus({ type: 'error', message: updateError.message })
    } else {
      setStatus({ type: 'success', message: 'セッションを更新しました。' })
      await fetchSessions()
    }

    setSavingId(null)
  }

  const handleCreateSession = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!client) return

    const formData = new FormData(event.currentTarget)
    const payload = {
      title: String(formData.get('title') ?? ''),
      speaker: String(formData.get('speaker') ?? ''),
      start_time: toISOStringWithTimezone(formData.get('start_time')),
      end_time: toISOStringWithTimezone(formData.get('end_time')),
    }

    setCreating(true)
    setStatus(null)

    const { error: insertError } = await client.from('sessions').insert(payload)

    if (insertError) {
      setStatus({ type: 'error', message: insertError.message })
    } else {
      event.currentTarget.reset()
      setStatus({ type: 'success', message: '新しいセッションを追加しました。' })
      await fetchSessions()
    }

    setCreating(false)
  }

  const handleSeedSessions = async () => {
    if (!client) return
    setStatus(null)
    const { error: insertError } = await client.from('sessions').insert(
      defaultSessions.map(({ id: _id, ...session }) => session),
    )

    if (insertError) {
      setStatus({ type: 'error', message: insertError.message })
      return
    }

    setStatus({ type: 'success', message: '初期セッションを投入しました。' })
    await fetchSessions()
  }

  const headline = useMemo(() => {
    const start = new Date(displayedSessions[0]?.start_time ?? fallbackStart)
    const end = new Date(displayedSessions.at(-1)?.end_time ?? fallbackStart)
    const eventDateFormatter = new Intl.DateTimeFormat('ja-JP', {
      month: 'long',
      day: 'numeric',
      weekday: 'short',
    })
    const timeRange = `${start.getHours().toString().padStart(2, '0')}:${start
      .getMinutes()
      .toString()
      .padStart(2, '0')} - ${end.getHours().toString().padStart(2, '0')}:${end
      .getMinutes()
      .toString()
      .padStart(2, '0')}`

    return `${eventDateFormatter.format(start)} ${timeRange}`
  }, [displayedSessions])

  return (
    <div className="min-h-screen bg-slate-950">
      <div className="mx-auto flex min-h-screen max-w-5xl flex-col gap-8 px-4 py-10 text-slate-100">
        <header className="flex flex-col gap-4 rounded-xl border border-slate-800 bg-slate-900/60 p-6 shadow-lg shadow-slate-900/50 backdrop-blur">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm uppercase tracking-[0.35em] text-slate-400">Mitsucari Tech Camp</p>
              <h1 className="mt-1 text-3xl font-semibold text-white md:text-4xl">社内勉強会タイムテーブル</h1>
            </div>
            {isSupabaseReady ? (
              <div className="flex items-center gap-3">
                {user?.email ? (
                  <>
                    <span className="rounded-full bg-emerald-500/10 px-3 py-1 text-sm text-emerald-300">
                      {user.email}
                    </span>
                    <button
                      type="button"
                      onClick={handleSignOut}
                      className="rounded-md border border-slate-700 px-3 py-1 text-sm font-medium text-slate-200 transition hover:border-slate-500 hover:text-white"
                    >
                      サインアウト
                    </button>
                  </>
                ) : (
                  <form onSubmit={handleSendMagicLink} className="flex items-center gap-2">
                    <input
                      type="email"
                      required
                      placeholder="編集権限のあるメールアドレス"
                      value={loginEmail}
                      onChange={(event) => setLoginEmail(event.target.value)}
                      className="w-56 rounded-md border border-slate-700 bg-slate-900 px-3 py-1 text-sm focus:border-emerald-400 focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={loginState !== 'idle'}
                      className="rounded-md bg-emerald-500 px-3 py-1 text-sm font-semibold text-emerald-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-70"
                    >
                      {loginState === 'sent' ? '送信済み' : loginState === 'sending' ? '送信中…' : 'ログインリンク送信'}
                    </button>
                  </form>
                )}
              </div>
            ) : (
              <span className="rounded-md bg-slate-800 px-3 py-1 text-sm text-slate-400">
                Supabase の環境変数が未設定です
              </span>
            )}
          </div>
          <p className="text-sm text-slate-400">
            開催日: <span className="font-medium text-slate-200">{headline}</span> / セッション数: {sessionCount} / 一枠 {sessionDurationMinutes}分
          </p>
          {status && (
            <div
              className={`rounded-md border px-4 py-2 text-sm ${
                status.type === 'error'
                  ? 'border-rose-500/40 bg-rose-500/10 text-rose-200'
                  : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
              }`}
            >
              {status.message}
            </div>
          )}
          {error && (
            <div className="rounded-md border border-rose-500/40 bg-rose-500/10 px-4 py-2 text-sm text-rose-200">
              {error}
            </div>
          )}
        </header>

        <main className="grid gap-6">
          <section className="rounded-xl border border-slate-800 bg-slate-900/50 p-6 shadow-lg shadow-slate-900/40">
            <div className="mb-6 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xl font-semibold text-white">タイムテーブル</h2>
              {isEditor && sessions.length === 0 && (
                <button
                  type="button"
                  onClick={handleSeedSessions}
                  className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-1 text-sm font-medium text-emerald-200 transition hover:border-emerald-400 hover:bg-emerald-500/20"
                >
                  デフォルト5枠を投入
                </button>
              )}
            </div>

            {loadingSessions ? (
              <p className="text-sm text-slate-400">読み込み中…</p>
            ) : (
              <ol className="space-y-4">
                {displayedSessions.map((session, index) => {
                  const start = new Date(session.start_time)
                  const end = new Date(session.end_time)

                  return (
                    <li key={session.id} className="rounded-lg border border-slate-800 bg-slate-900/70 p-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="text-sm uppercase tracking-[0.3em] text-slate-500">SESSION {index + 1}</div>
                          <h3 className="mt-1 text-2xl font-semibold text-white">{session.title || 'タイトル未設定'}</h3>
                          <p className="text-sm text-slate-400">{session.speaker || '登壇者未設定'}</p>
                        </div>
                        <div className="rounded-md bg-slate-800/80 px-3 py-2 text-right">
                          <p className="text-sm font-medium text-emerald-300">
                            {timeFormatter.format(start)} - {timeFormatter.format(end)}
                          </p>
                        </div>
                      </div>

                      {isEditor && session.id.startsWith('local-') === false && (
                        <form
                          className="mt-4 grid gap-3 rounded-md border border-slate-800 bg-slate-950/60 p-4"
                          onSubmit={(event) => handleUpdateSession(event, session.id)}
                        >
                          <div className="grid gap-2 md:grid-cols-2 md:gap-4">
                            <label className="grid gap-1 text-sm">
                              <span className="text-slate-300">タイトル</span>
                              <input
                                name="title"
                                defaultValue={session.title}
                                required
                                className="rounded-md border border-slate-800 bg-slate-900 px-3 py-2 text-sm text-white focus:border-emerald-400 focus:outline-none"
                              />
                            </label>
                            <label className="grid gap-1 text-sm">
                              <span className="text-slate-300">登壇者</span>
                              <input
                                name="speaker"
                                defaultValue={session.speaker}
                                required
                                className="rounded-md border border-slate-800 bg-slate-900 px-3 py-2 text-sm text-white focus:border-emerald-400 focus:outline-none"
                              />
                            </label>
                          </div>

                          <div className="grid gap-2 md:grid-cols-2 md:gap-4">
                            <label className="grid gap-1 text-sm">
                              <span className="text-slate-300">開始</span>
                              <input
                                name="start_time"
                                type="datetime-local"
                                required
      defaultValue={toLocalDateTimeInput(session.start_time)}
                                className="rounded-md border border-slate-800 bg-slate-900 px-3 py-2 text-sm text-white focus:border-emerald-400 focus:outline-none"
                              />
                            </label>
                            <label className="grid gap-1 text-sm">
                              <span className="text-slate-300">終了</span>
                              <input
                                name="end_time"
                                type="datetime-local"
                                required
      defaultValue={toLocalDateTimeInput(session.end_time)}
                                className="rounded-md border border-slate-800 bg-slate-900 px-3 py-2 text-sm text-white focus:border-emerald-400 focus:outline-none"
                              />
                            </label>
                          </div>

                          <div className="flex justify-end">
                            <button
                              type="submit"
                              disabled={savingId === session.id}
                              className="rounded-md bg-emerald-500 px-4 py-2 text-sm font-semibold text-emerald-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-70"
                            >
                              {savingId === session.id ? '保存中…' : '内容を保存'}
                            </button>
                          </div>
                        </form>
                      )}
                    </li>
                  )
                })}
              </ol>
            )}
          </section>

          {isEditor && (
            <section className="rounded-xl border border-slate-800 bg-slate-900/50 p-6 shadow-lg shadow-slate-900/40">
              <h2 className="text-xl font-semibold text-white">新しい枠を追加</h2>
              <p className="mt-1 text-sm text-slate-400">Supabase の sessions テーブルにレコードを追加します。</p>
              <form onSubmit={handleCreateSession} className="mt-4 grid gap-3 rounded-md border border-slate-800 bg-slate-950/60 p-4">
                <div className="grid gap-2 md:grid-cols-2 md:gap-4">
                  <label className="grid gap-1 text-sm">
                    <span className="text-slate-300">タイトル</span>
                    <input
                      name="title"
                      required
                      className="rounded-md border border-slate-800 bg-slate-900 px-3 py-2 text-sm text-white focus:border-emerald-400 focus:outline-none"
                    />
                  </label>
                  <label className="grid gap-1 text-sm">
                    <span className="text-slate-300">登壇者</span>
                    <input
                      name="speaker"
                      required
                      className="rounded-md border border-slate-800 bg-slate-900 px-3 py-2 text-sm text-white focus:border-emerald-400 focus:outline-none"
                    />
                  </label>
                </div>
                <div className="grid gap-2 md:grid-cols-2 md:gap-4">
                  <label className="grid gap-1 text-sm">
                    <span className="text-slate-300">開始</span>
                    <input
                      name="start_time"
                      type="datetime-local"
                      required
                      className="rounded-md border border-slate-800 bg-slate-900 px-3 py-2 text-sm text-white focus:border-emerald-400 focus:outline-none"
                    />
                  </label>
                  <label className="grid gap-1 text-sm">
                    <span className="text-slate-300">終了</span>
                    <input
                      name="end_time"
                      type="datetime-local"
                      required
                      className="rounded-md border border-slate-800 bg-slate-900 px-3 py-2 text-sm text-white focus:border-emerald-400 focus:outline-none"
                    />
                  </label>
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={creating}
                    className="rounded-md bg-emerald-500 px-4 py-2 text-sm font-semibold text-emerald-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-70"
                  >
                    {creating ? '追加中…' : 'セッションを追加'}
                  </button>
                </div>
              </form>
            </section>
          )}
        </main>

        <footer className="mt-auto pb-6 text-center text-xs text-slate-500">
          Powered by Vite · React · Supabase · Tailwind CSS
        </footer>
      </div>
    </div>
  )
}

export default App
