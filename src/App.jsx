import { useEffect, useRef, useState } from 'react'
import { Routes, Route, Link, Navigate } from 'react-router-dom'
import { supabase } from './supabase'

const roles = ['Batter', 'Bowler', 'All-rounder', 'Wicketkeeper']
const money = n => Number(n || 0).toLocaleString('en-IN')
const TOKEN_KEY = 'tpl_admin_session_token'
const MIN_PURSE = 1000
const MIN_TEAMS = 2
const BASE_PRICE = 300
const BID_INCREMENT = 200

const ageFrom = date => {
  if (!date) return ''
  const d = new Date(date + 'T00:00:00')
  const now = new Date()
  let age = now.getFullYear() - d.getFullYear()
  if (
    now.getMonth() < d.getMonth() ||
    (now.getMonth() === d.getMonth() && now.getDate() < d.getDate())
  ) age--
  return age >= 0 ? age : ''
}

const validJerseyNumber = value => /^[0-9]{1,10}$/.test(value)

async function uploadImage(bucket, file, folder) {
  if (!file) return null

  const ext = file.name.split('.').pop().toLowerCase()
  if (!['jpg', 'jpeg', 'png', 'webp'].includes(ext)) {
    throw new Error('Image must be JPG, PNG or WEBP.')
  }

  if (file.size > 5 * 1024 * 1024) {
    throw new Error('Image size must be 5 MB or less.')
  }

  const path = `${folder}/${crypto.randomUUID()}.${ext}`
  const { error } = await supabase.storage.from(bucket).upload(path, file, {
    upsert: false,
    contentType: file.type
  })

  if (error) throw error

  const { data } = supabase.storage.from(bucket).getPublicUrl(path)
  return { path, url: data.publicUrl }
}

// Delete player photos using Supabase Storage API.
async function removePlayerPhotos(paths, includeAllPlayerPhotos = false) {
  const photoPaths = new Set(
    (Array.isArray(paths) ? paths : [])
      .filter(path => typeof path === 'string' && path.startsWith('players/'))
  )

  if (includeAllPlayerPhotos) {
    let offset = 0
    const limit = 1000

    while (true) {
      const { data, error } = await supabase.storage
        .from('player-photos')
        .list('players', { limit, offset })

      if (error) throw error

      const files = data || []

      files.forEach(file => {
        if (file.name && file.id) {
          photoPaths.add(`players/${file.name}`)
        }
      })

      if (files.length < limit) break
      offset += limit
    }
  }

  const allPaths = [...photoPaths]

  if (!allPaths.length) return 0

  for (let i = 0; i < allPaths.length; i += 100) {
    const batch = allPaths.slice(i, i + 100)
    const { error } = await supabase.storage
      .from('player-photos')
      .remove(batch)

    if (error) throw error
  }

  return allPaths.length
}

function usePlayerStats(playerId) {
  const [stats, setStats] = useState({})

  useEffect(() => {
    supabase.rpc('get_player_career_stats').then(({ data, error }) => {
      if (error) {
        console.error('Player stats:', error.message)
        return
      }
      setStats(Object.fromEntries((data || []).map(x => [x.player_id, x])))
    })
  }, [playerId])

  return stats
}

function PlayerCard({ player, stats, priceLabel, price, bidder }) {
  return <div className="pc">
    <div className="pc-photo">
      {player.photo_url ? <img src={player.photo_url} alt={player.name} /> : <span>🏏</span>}
    </div>
    <div className="pc-body">
      <div className="pc-tag">PLAYER #{player.registration_no} · JERSEY {player.jersey_number ?? '—'}</div>
      <h2>{player.name}</h2>
      <p>{player.role} · {player.age} years</p>

      <div className="pc-stats">
        <div><b>{stats?.matches ?? '—'}</b><span>Matches</span></div>
        <div><b>{stats?.runs ?? '—'}</b><span>Runs</span></div>
        <div><b>{stats?.wickets ?? '—'}</b><span>Wickets</span></div>
        <div><b>{stats?.strike_rate ?? '—'}</b><span>Strike Rate</span></div>
        <div><b>{stats?.economy ?? '—'}</b><span>Economy</span></div>
      </div>

      <div className="pc-money">
        <div><span>Base price</span><b>{money(player.base_price || BASE_PRICE)} PTS</b></div>
        <div className="pc-main"><span>{priceLabel}</span><b>{price}</b></div>
      </div>
      {bidder && <div className="pc-bidder">{bidder}</div>}
    </div>
  </div>
}

const extraCss = `
.auction-stage>.pc{grid-column:1/-1;margin:0}
.pc{display:grid;grid-template-columns:minmax(0,280px) minmax(0,1fr);gap:20px;width:100%;box-sizing:border-box;padding:18px;border-radius:18px;background:linear-gradient(135deg,#0b1f4d,#132f6b);color:#fff;border:2px solid #f5c542;margin:12px 0}
.pc-photo{aspect-ratio:3/4;border-radius:14px;overflow:hidden;background:#06122e;display:grid;place-items:center;font-size:64px}
.pc-photo img{width:100%;height:100%;object-fit:contain}
.pc-body{display:flex;flex-direction:column;gap:12px;min-width:0}
.pc .pc-body h2{margin:0;color:#fff;font-size:30px;overflow-wrap:anywhere}
.pc .pc-body p{margin:0;color:#cbd5e1}
.pc-tag{color:#f5c542;font-weight:700;font-size:13px}
.pc-stats{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px}
.pc-stats div,.pc-money div{background:rgba(255,255,255,.1);border-radius:10px;padding:10px;text-align:center}
.pc-stats b{display:block;font-size:22px}
.pc-stats span,.pc-money span{display:block;font-size:12px;color:#cbd5e1}
.pc-money{display:grid;grid-template-columns:1fr 1.4fr;gap:8px}
.pc-money b{font-size:20px}
.pc-money .pc-main{background:#f5c542;color:#111827}
.pc-money .pc-main span{color:#111827}
.pc-money .pc-main b{font-size:28px}
.pc-bidder{display:flex;flex-wrap:wrap;gap:8px}
.pc .pc-bidder>div{flex:1 1 160px;padding:10px 14px;border-radius:10px;background:#fff;border:2px solid #cbd5e1;box-shadow:0 3px 0 #94a3b8;overflow-wrap:anywhere}
.pc .pc-bidder>button.secondary{background:rgba(255,255,255,.1);color:#fff;border:0;box-shadow:none;border-radius:10px;padding:10px;font-size:22px;font-weight:700;text-align:center}
nav a[href="/admin"]{margin-left:14px;padding-left:24px;border-left:2px solid currentColor}
.squad{display:flex;flex-direction:column;gap:6px;margin-top:16px}
.squad-card{display:flex;align-items:center;gap:12px;padding:6px 10px;border-radius:10px;background:rgba(148,163,184,.12);border:1px solid rgba(148,163,184,.35);color:inherit}
.squad-card img,.squad-card .no-photo{width:36px;height:36px;object-fit:cover;border-radius:6px;flex-shrink:0;display:grid;place-items:center;background:rgba(148,163,184,.2)}
.squad-card>div{flex:1;min-width:0;display:grid;grid-template-columns:minmax(0,1fr) 52px 96px;align-items:center;gap:8px}
.squad-card b{font-size:15px;overflow-wrap:anywhere}
.squad-card>div>span{text-align:center;font-weight:700}
.squad-card small{text-align:right;opacity:.75;font-size:13px}
.pc-bidder span{display:block;font-size:12px;color:#475569}
.pc-bidder b{display:block;font-size:22px;color:#0f172a}
.bid-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:12px}
.bid-grid button.bid-card{display:flex;flex-direction:column;align-items:center;gap:7px;width:100%;height:100%;margin:0;padding:16px;border-radius:14px;background:linear-gradient(145deg,#102653,#1b3c72);color:#fff;border:1px solid #526b94;box-shadow:0 4px 12px #08152b30}
.bid-grid button.bid-card span,.bid-grid button.bid-card small{color:#d5e2f4}
.bid-grid button.bid-card.top{background:linear-gradient(145deg,#163363,#214b81);border:2px solid #f5c542}
.bid-grid button.bid-card.top span{color:#f5c542}
.team-grid .team-card{background:linear-gradient(145deg,#102653,#1b3c72);color:#fff;border:1px solid #526b94;border-radius:14px;box-shadow:0 4px 12px #08152b30}
.team-grid .team-card small{color:#d5e2f4}
.team-export{display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:flex-end}
.view-teams .admin-head,.view-teams .restart-panel{display:block!important}
.bid-card img{width:56px;height:56px;object-fit:contain}
.auction-actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:20px;padding-top:16px;border-top:2px solid #cbd5e1;clear:both}
@media(max-width:640px){.pc{grid-template-columns:1fr}.pc-photo{width:100%;max-width:260px;margin:0 auto}.pc-stats{grid-template-columns:repeat(3,1fr)}}
`

function Layout({ children }) {
  return <>
    <style>{extraCss}</style>
    <header>
      <Link to="/" className="brand">🏏 TPL <span>AUCTION</span></Link>
      <nav>
        <Link to="/register">Player Registration</Link>
        <Link to="/auction">Live Auction</Link>
        <Link to="/teams">Teams</Link>
        <Link to="/admin">Admin</Link>
      </nav>
    </header>
    <main>{children}</main>
    <footer>Tawarewadi Premier League · Live Auction Platform</footer>
  </>
}

function Home() {
  return <section className="hero">
    <div className="eyebrow">TAWAREWADI PREMIER LEAGUE</div>
    <h1>THE BIG<br /><em>PLAYER AUCTION</em></h1>
    <p>Register players. Build teams. Let the auction begin.</p>
    <div className="actions">
      <Link className="btn" to="/register">Register as Player</Link>
      <Link className="btn secondary" to="/auction">View Live Auction</Link>
    </div>
  </section>
}

function Register() {
  const [form, setForm] = useState({
    name: '',
    dob: '',
    role: 'Batter',
    jersey_number: ''
  })
  const [photo, setPhoto] = useState(null)
  const [preview, setPreview] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [registrationOpen, setRegistrationOpen] = useState(null)

  const age = ageFrom(form.dob)

  useEffect(() => {
    supabase.from('auction_settings').select('registration_open').eq('id', 1).maybeSingle()
      .then(({ data, error }) => {
        if (error) {
          setMsg(`Unable to load status: ${error.message}`)
          return
        }
        setRegistrationOpen(data?.registration_open ?? false)
      })
  }, [])

  useEffect(() => {
    if (!photo) {
      setPreview('')
      return
    }
    const url = URL.createObjectURL(photo)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [photo])

  const change = e => {
    const { name, value } = e.target

    if (name === 'jersey_number' && !/^[0-9]*$/.test(value)) return

    setForm({ ...form, [name]: value })
  }

  async function submit(e) {
    e.preventDefault()
    setMsg('')

    if (!photo) {
      setMsg('Please upload your player photo.')
      return
    }
    if (!age || age < 10 || age > 100) {
      setMsg('Please enter a valid date of birth.')
      return
    }
    if (!validJerseyNumber(form.jersey_number)) {
      setMsg('Please enter a valid jersey number.')
      return
    }
    if (registrationOpen !== true) {
      setMsg('Player registration is currently closed.')
      return
    }

    setBusy(true)
    let uploadedPath = null

    try {
      const uploaded = await uploadImage('player-photos', photo, 'players')
      uploadedPath = uploaded.path

      const id = crypto.randomUUID()
      const { data: row, error } = await supabase.from('players').insert({
        id,
        name: form.name.trim(),
        date_of_birth: form.dob,
        age,
        role: form.role,
        jersey_number: form.jersey_number,
        photo_path: uploaded.path,
        photo_url: uploaded.url
      }).select('registration_no').single()

      if (error) throw error

      setMsg(`Registration successful! Your registration number is ${row.registration_no}.`)
      setForm({ name: '', dob: '', role: 'Batter', jersey_number: '' })
      setPhoto(null)
      e.target.reset()
    } catch (err) {
      if (uploadedPath) {
        await supabase.storage.from('player-photos').remove([uploadedPath])
      }
      setMsg(err.message || 'Registration failed. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return <section className="panel narrow">
    <div className="eyebrow">PLAYER ENTRY</div>
    <h1>Player Registration</h1>
    <p className="muted">Fill in your details carefully. Your age is calculated from your date of birth.</p>

    {registrationOpen === false && <div className="notice">Player registration is currently closed.</div>}
    {registrationOpen === null && <div className="notice">Checking registration status...</div>}

    {registrationOpen === true && <form onSubmit={submit} className="form">
      <label>Player full name
        <input name="name" value={form.name} onChange={change} required maxLength="80" placeholder="Enter player name" />
      </label>

      <div className="two">
        <label>Date of birth
          <input type="date" name="dob" value={form.dob} onChange={change} required max={new Date().toISOString().slice(0, 10)} />
        </label>
        <label>Calculated age
          <input value={age === '' ? '' : `${age} years`} readOnly placeholder="Auto calculated" />
        </label>
      </div>

      <label>Player role
        <select name="role" value={form.role} onChange={change}>
          {roles.map(r => <option key={r}>{r}</option>)}
        </select>
      </label>

      <label>Jersey Number
        <input
          type="text"
          name="jersey_number"
          value={form.jersey_number}
          onChange={change}
          inputMode="numeric"
          pattern="[0-9]{1,10}"
          maxLength={10}
          placeholder="Enter jersey number"
          required
        />
        <small>Enter digits only. Leading zeros are preserved. Duplicate jersey numbers are allowed.</small>
      </label>

      <label>Player photo
        <input type="file" accept="image/jpeg,image/png,image/webp" onChange={e => setPhoto(e.target.files?.[0] || null)} required />
        <small>JPG, PNG or WEBP · Maximum 5 MB</small>
      </label>

      {photo && <div className="photo-preview">
        {preview && <img src={preview} alt="Selected player" />}
        <span>{photo.name}</span>
      </div>}

      <button disabled={busy}>{busy ? 'Submitting...' : 'Submit Registration'}</button>
      {msg && <div className="notice">{msg}</div>}
    </form>}

    {msg && registrationOpen !== true && <div className="notice">{msg}</div>}
  </section>
}

function Login({ onLogin }) {
  const [adminName, setAdminName] = useState('TPL_Auction')
  const [secretCode, setSecretCode] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e) {
    e.preventDefault()
    setError('')
    setBusy(true)

    try {
      const { data, error: rpcError } = await supabase.rpc('admin_login', {
        p_admin_name: adminName.trim(),
        p_secret_code: secretCode.trim(),
        p_password: password
      })

      if (rpcError) throw rpcError
      if (!data?.ok) throw new Error(data?.message || 'Invalid login details.')

      sessionStorage.setItem(TOKEN_KEY, data.token)
      onLogin(data.token)
    } catch (err) {
      setError(err.message || 'Login failed.')
    } finally {
      setBusy(false)
    }
  }

  return <section className="panel narrow">
    <div className="eyebrow">SECURE ACCESS</div>
    <h1>Admin Login</h1>
    <form className="form" onSubmit={submit}>
      <label>Admin Name
        <input value={adminName} onChange={e => setAdminName(e.target.value)} required />
      </label>
      <label>Secret Code
        <input value={secretCode} onChange={e => setSecretCode(e.target.value)} inputMode="numeric" maxLength={4} required />
      </label>
      <label>Password
        <input type="password" value={password} onChange={e => setPassword(e.target.value)} required />
      </label>
      <button disabled={busy}>{busy ? 'Verifying...' : 'Sign in'}</button>
      {error && <div className="notice">{error}</div>}
    </form>
  </section>
}

function Admin() {
  const [token, setToken] = useState(() => sessionStorage.getItem(TOKEN_KEY))
  const [players, setPlayers] = useState([])
  const [nameMatches, setNameMatches] = useState([])
  const [showTeams, setShowTeams] = useState(false)
  const [swapPlayerId, setSwapPlayerId] = useState(null)
  const [teams, setTeams] = useState([])
  const [settings, setSettings] = useState(null)
  const [current, setCurrent] = useState(null)

  const [teamName, setTeamName] = useState('')
  const [teamLogo, setTeamLogo] = useState(null)
  const [editingTeam, setEditingTeam] = useState(null)
  const [editingTeamLogo, setEditingTeamLogo] = useState(null)
  const [removeTeamLogo, setRemoveTeamLogo] = useState(false)

  const [editingPlayer, setEditingPlayer] = useState(null)
  const [playerEditForm, setPlayerEditForm] = useState({
    name: '',
    dob: '',
    role: 'Batter',
    jersey_number: ''
  })

  const [purse, setPurse] = useState('')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [checking, setChecking] = useState(Boolean(sessionStorage.getItem(TOKEN_KEY)))
  const [restartChoiceOpen, setRestartChoiceOpen] = useState(false)
  const loadVersion = useRef(0)
  const historyVersion = useRef(0)
  const playerNames = useRef(new Map())
  const stats = usePlayerStats(current?.current_player_id)

  async function load(activeToken = token, refreshHistory = true) {
    if (!activeToken) return

    const version = ++loadVersion.current
    if (refreshHistory) {
      const historyRequest = ++historyVersion.current
      void supabase.rpc('admin_history_options', { p_admin_token: activeToken }).then(({ data, error }) => {
        if (historyRequest !== historyVersion.current) return
        if (error) setStatus(error.message)
        else setNameMatches(data || [])
      })
    }
    const dashboard = await supabase.rpc('admin_get_dashboard', { p_admin_token: activeToken })
    if (version !== loadVersion.current) return
    const { data, error } = dashboard

    if (error) {
      sessionStorage.removeItem(TOKEN_KEY)
      setToken(null)
      setChecking(false)
      setStatus(error.message)
      return
    }

    setPlayers(data?.players || [])

    playerNames.current = new Map((data?.players || []).map(p => [
      p.id, JSON.stringify([p.name, p.date_of_birth, p.jersey_number])
    ]))
    setTeams(data?.teams || [])
    setSettings(data?.settings || null)
    setCurrent(data?.state || null)

    if (data?.settings?.purse_locked === true && data?.settings?.default_purse != null) {
      setPurse(String(data.settings.default_purse))
    }

    setChecking(false)
  }

  useEffect(() => {
    if (token) load(token)
    else setChecking(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!token) return
    let refreshTimer
    let needsHistory = false
    const scheduleLoad = (refreshHistory = false) => {
      needsHistory = needsHistory || refreshHistory === true
      clearTimeout(refreshTimer)
      refreshTimer = setTimeout(() => {
        const refresh = needsHistory
        needsHistory = false
        void load(token, refresh)
      }, 250)
    }
    const channel = supabase.channel('admin-dashboard-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'players' }, payload => {
        const p = payload.new
        const signature = p?.id ? JSON.stringify([p.name, p.date_of_birth, p.jersey_number]) : null
        scheduleLoad(payload.eventType !== 'UPDATE' || !p?.id || playerNames.current.get(p.id) !== signature)
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'teams' }, scheduleLoad)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'auction_state' }, scheduleLoad)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'auction_settings' }, scheduleLoad)
      .subscribe()

    return () => {
      clearTimeout(refreshTimer)
      supabase.removeChannel(channel)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token])

  async function runRpc(name, args, successMessage) {
    setBusy(true)
    setStatus('')

    try {
      const { error } = await supabase.rpc(name, {
        p_admin_token: token,
        ...args
      })
      if (error) throw error

      setStatus(successMessage)
      await load(token, !['auction_admin_action', 'auction_team_bid', 'sell_current_player',
        'update_auction_settings', 'set_common_team_purse'].includes(name))
      return true
    } catch (err) {
      setStatus(err.message || 'Action failed.')
      return false
    } finally {
      setBusy(false)
    }
  }

  async function runResetRpc(name, args, successMessage, includeAllPhotos = false) {
    setBusy(true)
    setStatus('')

    try {
      const { data, error } = await supabase.rpc(name, {
        p_admin_token: token,
        ...args
      })

      if (error) throw error
      if (data?.ok !== true) {
        throw new Error(data?.message || 'Database reset could not be completed.')
      }

      let photoMessage = ''

      try {
        const deletedPhotoCount = await removePlayerPhotos(
          data?.photo_paths || [],
          includeAllPhotos
        )
        photoMessage = ` ${deletedPhotoCount} player photo(s) deleted.`
      } catch (photoError) {
        photoMessage = ` WARNING: Database reset succeeded, but photo cleanup failed: ${photoError.message}. Please contact the administrator to clean up remaining player photos.`
      }

      setStatus(successMessage + photoMessage)
      await load(token)
      return true
    } catch (err) {
      setStatus(err.message || 'Action failed.')
      return false
    } finally {
      setBusy(false)
    }
  }

  async function updateRegistrationSetting(open) {
    await runRpc('update_auction_settings', {
      p_registration_open: open,
      p_default_purse: Number(settings?.default_purse ?? (purse ? Number(purse) : MIN_PURSE))
    }, open ? 'Player registration opened.' : 'Player registration closed.')
  }

  async function saveCommonPurse(e) {
    e.preventDefault()

    const amount = Number(purse)
    if (!Number.isSafeInteger(amount) || amount < MIN_PURSE) {
      setStatus(`Common purse must be at least ${money(MIN_PURSE)} points.`)
      return
    }

    if (teams.length < MIN_TEAMS) {
      setStatus('At least 2 teams are required before setting the common purse.')
      return
    }

    if (current?.status !== 'waiting') {
      setStatus('Common purse cannot be changed after the auction starts.')
      return
    }

    await runRpc('set_common_team_purse', {
      p_amount: amount
    }, `Common purse of ${money(amount)} points applied to all teams.`)
  }

  async function addTeam(e) {
    e.preventDefault()
    if (!teamName.trim()) return

    if (current?.status !== 'waiting') {
      setStatus('Teams cannot be added after the auction starts.')
      return
    }

    setBusy(true)
    setStatus('')
    let uploaded = null

    try {
      if (teamLogo) {
        uploaded = await uploadImage('team-logos', teamLogo, 'teams')
      }

      const { data: teamId, error } = await supabase.rpc('create_auction_team', {
        p_admin_token: token,
        p_name: teamName.trim()
      })

      if (error) throw error

      if (uploaded) {
        const { error: logoError } = await supabase.rpc('admin_update_team', {
          p_admin_token: token,
          p_team_id: teamId,
          p_name: teamName.trim(),
          p_logo_path: uploaded.path,
          p_logo_url: uploaded.url
        })

        if (logoError) throw logoError
      }

      setTeamName('')
      setTeamLogo(null)
      setStatus('Team created successfully.')
      await load(token)
    } catch (err) {
      if (uploaded) {
        await supabase.storage.from('team-logos').remove([uploaded.path])
      }
      setStatus(err.message || 'Team creation failed.')
    } finally {
      setBusy(false)
    }
  }

  function startEditTeam(team) {
    setEditingTeam(team)
    setEditingTeamLogo(null)
    setRemoveTeamLogo(false)
  }

  async function saveTeamEdit(e) {
    e.preventDefault()
    if (!editingTeam) return

    setBusy(true)
    setStatus('')
    let uploaded = null

    try {
      if (editingTeamLogo) {
        uploaded = await uploadImage('team-logos', editingTeamLogo, 'teams')
      }

      const logoPath = removeTeamLogo
        ? null
        : uploaded?.path ?? editingTeam.logo_path ?? null

      const logoUrl = removeTeamLogo
        ? null
        : uploaded?.url ?? editingTeam.logo_url ?? null

      const { error } = await supabase.rpc('admin_update_team', {
        p_admin_token: token,
        p_team_id: editingTeam.id,
        p_name: editingTeam.name.trim(),
        p_logo_path: logoPath,
        p_logo_url: logoUrl
      })

      if (error) throw error

      setEditingTeam(null)
      setEditingTeamLogo(null)
      setRemoveTeamLogo(false)
      setStatus('Team updated successfully.')
      await load(token)
    } catch (err) {
      if (uploaded) {
        await supabase.storage.from('team-logos').remove([uploaded.path])
      }
      setStatus(err.message || 'Team update failed.')
    } finally {
      setBusy(false)
    }
  }

  async function deleteTeam(team) {
    const confirmed = window.confirm(
      `Delete team "${team.name}"?\n\nThe team and its logo will be deleted. Players will remain sold with their existing sold prices, but their team assignment will be cleared.`
    )

    if (!confirmed) return

    setBusy(true)
    setStatus('')

    try {
      const { data, error } = await supabase.rpc('admin_delete_team', {
        p_admin_token: token,
        p_team_id: team.id
      })

      if (error) throw error

      if (data?.ok !== true) {
        throw new Error(data?.message || 'Team deletion failed.')
      }

      let message = `${team.name} deleted successfully.`

      // Delete team logo through Supabase Storage API.
      if (data.logo_path) {
        const { error: storageError } = await supabase.storage
          .from('team-logos')
          .remove([data.logo_path])

        if (storageError) {
          message += ` WARNING: Team deleted, but logo cleanup failed: ${storageError.message}`
        }
      }

      if (editingTeam?.id === team.id) setEditingTeam(null)

      setTeamName('')
      setTeamLogo(null)
      setStatus(message)

      await load(token)
    } catch (err) {
      setStatus(err.message || 'Team deletion failed.')
    } finally {
      setBusy(false)
    }
  }

  async function auctionAction(action, playerId = null) {
    await runRpc('auction_admin_action', {
      p_action: action,
      p_player_id: playerId
    }, `${action.replaceAll('_', ' ')} completed.`)
  }

  async function bidForTeam(teamId) {
    if (!current?.current_player_id || current?.status !== 'live') return

    await runRpc('auction_team_bid', {
      p_team_id: teamId
    }, 'Bid recorded.')
  }

  async function sellPlayer() {
    await runRpc('sell_current_player', {}, 'Player sold and assigned.')
  }

  async function restartAuction(mode) {
    const isUnsoldMode = mode === 'unsold_all'

    const confirmed = window.confirm(
      isUnsoldMode
        ? 'Restart – All Players Unsold?\n\nAll sold players will return to the auction pool. Their existing team assignments and sold prices will be cleared.\n\nGenuine registrations, registration numbers and photos will be preserved. Test players will be deleted.'
        : 'Restart – Keep Sold Players with Existing Teams?\n\nAlready sold players will remain assigned to their current teams. Their sold prices will be retained and deducted from the newly configured purse.\n\nGenuine registrations, registration numbers and photos will be preserved. Test players will be deleted.'
    )

    if (!confirmed) return

    const success = await runResetRpc(
      'restart_auction',
      { p_mode: mode },
      isUnsoldMode
        ? 'Auction restarted. All genuine players are now unsold. Team setup is open again.'
        : 'Auction restarted. Sold players remain with their existing teams. Team setup is open again.'
    )

    if (success) {
      setEditingPlayer(null)
      setEditingTeam(null)
      setRestartChoiceOpen(false)
    }
  }

  async function deletePlayer(player) {
    const confirmed = window.confirm(
      `Delete player ${player.name} (Registration No. ${player.registration_no})? This cannot be undone.`
    )
    if (!confirmed) return

    // list se turant hatao, database ka kaam peeche chalega
    setPlayers(list => list.filter(p => p.id !== player.id))

    const success = await runRpc('admin_delete_player', {
      p_player_id: player.id
    }, `${player.name} deleted.`)

    if (!success) {
      await load(token)
      return
    }

    if (player.photo_path) {
      removePlayerPhotos([player.photo_path]).catch(error =>
        setStatus(`${player.name} deleted, but photo was not removed: ${error.message}`)
      )
    }
  }

  function startEditPlayer(player) {
    setEditingPlayer(player)
    setPlayerEditForm({
      name: player.name || '',
      dob: player.date_of_birth || '',
      role: player.role || 'Batter',
      jersey_number: player.jersey_number == null ? '' : String(player.jersey_number)
    })
  }

  async function savePlayerEdit(e) {
    e.preventDefault()
    if (!editingPlayer) return

    if (!validJerseyNumber(playerEditForm.jersey_number)) {
      setStatus('Please enter a valid jersey number.')
      return
    }

    const success = await runRpc('admin_update_player', {
      p_player_id: editingPlayer.id,
      p_name: playerEditForm.name.trim(),
      p_date_of_birth: playerEditForm.dob,
      p_role: playerEditForm.role,
      p_jersey_number: playerEditForm.jersey_number
    }, 'Player details and jersey number updated. Existing photo and registration number are unchanged.')

    if (success) setEditingPlayer(null)
  }

  async function deleteAllPlayers() {
    const first = window.confirm(
      'WARNING: Delete ALL player registrations, including genuine players and test players? All player photos and registration numbers will also be deleted. Teams will be preserved.'
    )
    if (!first) return

    const second = window.confirm(
      'FINAL CONFIRMATION: This permanently deletes every player and all player photos. Continue?'
    )
    if (!second) return

    const success = await runResetRpc(
      'admin_delete_all_players',
      {},
      'All player records deleted. Teams preserved and auction reset.',
      true
    )

    if (success) setEditingPlayer(null)
  }

  async function logout() {
    try {
      await supabase.rpc('admin_logout', { p_admin_token: token })
    } finally {
      sessionStorage.removeItem(TOKEN_KEY)
      setToken(null)
      setPlayers([])
      setTeams([])
      setSettings(null)
      setCurrent(null)
      setStatus('')
    }
  }

  async function exportExcel() {
    try {
      const genuinePlayers = players.filter(p => !p.is_test)

      const data = genuinePlayers.map(p => ({
        'Registration No.': p.registration_no,
        'Player Name': p.name,
        'Jersey Number': p.jersey_number ?? '',
        'Date of Birth': p.date_of_birth || '',
        Age: p.age,
        Role: p.role,
        Status: p.status,
        'Sold To': teams.find(t => t.id === p.sold_to_team_id)?.name || ''
      }))

      const XLSX = await import('xlsx')
      const ws = XLSX.utils.json_to_sheet(data)
      const wb = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(wb, ws, 'Players')
      XLSX.writeFile(wb, 'tpl-players.xlsx')
      setStatus('Excel file downloaded.')
    } catch (err) {
      setStatus(err.message || 'Excel export failed.')
    }
  }

  // The SQL function returns candidates for each registered player.
  const swapMatchesFor = player => {
    const own = nameMatches.filter(m => m.player_id === player.id)
    const unique = [...new Map(own.map(m => [m.history_id, m])).values()]
    // Keep every candidate available so an unlinked match can be selected.
    return unique
  }

  async function pickHistory(playerId, historyId, side) {
    setBusy(true)
    setStatus('')
    try {
      const { error } = await supabase.rpc('admin_pick_history', {
        p_admin_token: token,
        p_player_id: playerId,
        p_history_id: historyId,
        p_keep: side
      })
      if (error) throw error
      setSwapPlayerId(null)
      setStatus('Player data updated.')
      void load(token)
    } catch (err) {
      setStatus(err.message || 'Action failed.')
    } finally {
      setBusy(false)
    }
  }
  const genuinePlayers = players.filter(p => !p.is_test)
  const currentPlayer = genuinePlayers.find(p => p.id === current?.current_player_id)
  const highestTeam = teams.find(t => t.id === current?.highest_bid_team_id)
  const currentBid = Number(current?.current_bid || 0)
  const nextBid = currentBid > 0 ? currentBid + BID_INCREMENT : BASE_PRICE + BID_INCREMENT
  const purseLocked = settings?.purse_locked === true
  const auctionWaiting = current?.status === 'waiting'
  const canStartAuction =
    teams.length >= MIN_TEAMS &&
    purseLocked &&
    Number(settings?.default_purse || 0) >= MIN_PURSE
  const auctionStarted = ['live', 'paused'].includes(current?.status)

  if (checking) return <section className="panel narrow"><h2>Checking admin session...</h2></section>
  if (!token) return <Login onLogin={t => { setToken(t); setChecking(false); load(t) }} />

  return <section className={showTeams ? 'stack view-teams' : 'stack view-home'}>
    <div className="panel admin-head">
      <div className="row spread">
        <div>
          <div className="eyebrow">CONTROL ROOM</div>
          <h1>Admin Dashboard</h1>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button
            type="button"
            className="small secondary"
            disabled={busy}
            onClick={() => setRestartChoiceOpen(true)}
          >
            Restart Auction
          </button>
          <button
            className={settings?.registration_open ? 'small' : 'small secondary'}
            onClick={() => updateRegistrationSetting(!settings?.registration_open)}
            disabled={busy}
          >
            {settings?.registration_open ? 'Stop Registrations' : 'Open Registrations'}
          </button>
          <button className="small secondary" onClick={() => setShowTeams(true)}>
            Teams & Common Purse
          </button>
          <button className="small secondary" onClick={logout}>Sign out</button>
        </div>
      </div>

      <div className="stats">
        <div><b>{genuinePlayers.length}</b><span>Registered players</span></div>
        <div><b>{teams.length}</b><span>Teams</span></div>
        <div><b>{genuinePlayers.filter(p => p.status === 'sold').length}</b><span>Sold players</span></div>
        <div><b>{genuinePlayers.filter(p => p.status === 'unsold').length}</b><span>Unsold players</span></div>
      </div>

      <div className="actions">
        <button className="small" onClick={exportExcel}>Download Excel</button>
        <button className="small secondary" onClick={() => load()}>Refresh</button>
      </div>
      {status && <div className="notice">{status}</div>}
    </div>

    {restartChoiceOpen && <div className="panel restart-panel">
      <h2>Choose Restart Option</h2>
      <p className="muted">Choose what happens to sold players.</p>
      <div className="form">
        <button type="button" disabled={busy} onClick={() => restartAuction('unsold_all')}>
          Restart – All Players Unsold
        </button>
        <button type="button" className="secondary" disabled={busy} onClick={() => restartAuction('keep_sold')}>
          Restart – Keep Sold Players with Existing Teams
        </button>
        <button type="button" className="secondary" disabled={busy} onClick={() => setRestartChoiceOpen(false)}>
          Cancel
        </button>
      </div>
    </div>}

    {showTeams && <div className="panel teams-panel">
      <button type="button" className="small secondary" onClick={() => setShowTeams(false)}>
        ← Back
      </button>
      <h2>Teams & common purse</h2>
      {status && <div className="notice">{status}</div>}

      <form className="form" onSubmit={addTeam}>
        <label>New team name
          <input
            value={teamName}
            onChange={e => setTeamName(e.target.value)}
            placeholder="Enter team name"
            required
            maxLength="60"
            disabled={!auctionWaiting || busy}
          />
        </label>
        <label>Team logo (optional)
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={e => setTeamLogo(e.target.files?.[0] || null)}
            disabled={!auctionWaiting || busy}
          />
          <small>JPG, PNG or WEBP · Maximum 5 MB</small>
        </label>
        <button disabled={busy || !auctionWaiting}>Create Team</button>
        {!auctionWaiting && <small>Team creation is locked after the auction starts. Restart the auction to make changes.</small>}
      </form>

      <div className="team-list">
        {teams.map(t => <div className="team-line" key={t.id}>
          <div className="row" style={{ alignItems: 'center', gap: 12 }}>
            {t.logo_url
              ? <img src={t.logo_url} alt={`${t.name} logo`} style={{ width: 48, height: 48, objectFit: 'contain', borderRadius: 8 }} />
              : <span style={{ fontSize: 28 }}>🏏</span>}
            <div>
              <b>{t.name}</b>
              <div><small>{money(t.remaining_purse)} / {money(t.initial_purse)} pts</small></div>
            </div>
          </div>
          <div className="row wrap">
            <button type="button" className="small secondary" onClick={() => startEditTeam(t)} disabled={busy}>
              Edit
            </button>
            <button
              type="button"
              className="small secondary"
              onClick={() => deleteTeam(t)}
              disabled={busy || !auctionWaiting}
            >
              Delete
            </button>
          </div>
        </div>)}
        {!teams.length && <p className="muted">No teams created yet.</p>}
      </div>

      {editingTeam && <div className="panel" style={{ marginTop: 16 }}>
        <h3>Edit Team</h3>
        <form className="form" onSubmit={saveTeamEdit}>
          <label>Team name
            <input
              value={editingTeam.name}
              onChange={e => setEditingTeam({ ...editingTeam, name: e.target.value })}
              required
              maxLength="60"
              disabled={!auctionWaiting}
            />
          </label>

          {editingTeam.logo_url && !removeTeamLogo && (
            <div className="photo-preview">
              <img src={editingTeam.logo_url} alt="Current team logo" style={{ objectFit: 'contain' }} />
              <span>Current team logo</span>
            </div>
          )}

          <label>Change team logo
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={e => {
                setEditingTeamLogo(e.target.files?.[0] || null)
                setRemoveTeamLogo(false)
              }}
            />
            <small>JPG, PNG or WEBP · Maximum 5 MB</small>
          </label>

          {editingTeam.logo_url && <button
            type="button"
            className="small secondary"
            onClick={() => {
              setRemoveTeamLogo(true)
              setEditingTeamLogo(null)
            }}
          >
            Remove current logo
          </button>}

          <div className="row wrap">
            <button disabled={busy}>Save Team</button>
            <button type="button" className="secondary" onClick={() => setEditingTeam(null)} disabled={busy}>
              Cancel
            </button>
          </div>
        </form>
      </div>}

      <div className="divider" />

      <h3>Common starting purse</h3>
      <form className="inline-form" onSubmit={saveCommonPurse}>
        <input
          type="number"
          min={MIN_PURSE}
          step="1"
          value={purse}
          onChange={e => setPurse(e.target.value)}
          required
          placeholder="Enter common purse"
          disabled={!auctionWaiting || busy}
        />
        <button disabled={busy || !auctionWaiting || teams.length < MIN_TEAMS}>
          Save & Apply to All Teams
        </button>
      </form>

      <div className="notice">
        {teams.length < MIN_TEAMS
          ? `Create at least ${MIN_TEAMS} teams. There is no maximum team limit.`
          : purseLocked
            ? `Common purse configured: ${money(settings?.default_purse)} points per team.`
            : 'Save the common purse before starting the auction.'}
      </div>
      <button
        type="button"
        style={{ width: '100%', marginTop: 16 }}
        onClick={() => {
          setShowTeams(false)
          setTimeout(() => document.getElementById('auction-controls')?.scrollIntoView(), 0)
        }}
      >
        ← Back to Auction
      </button>
    </div>}
    {!showTeams && <>
    <div id="auction-controls" className="panel">
      <h2>Auction controls</h2>
      <div className="row wrap">
        <button
          disabled={busy || !canStartAuction || !auctionWaiting}
          onClick={() => auctionAction('start')}
        >
          Start auction
        </button>
        <button
          className="secondary"
          disabled={busy || current?.status !== 'live'}
          onClick={() => auctionAction('pause')}
        >
          Pause
        </button>
        <button
          className="secondary"
          disabled={busy || current?.status !== 'paused'}
          onClick={() => auctionAction('resume')}
        >
          Resume
        </button>
      </div>

      {!auctionStarted && <p className="muted">
        {!auctionWaiting
          ? `Current auction status: ${current?.status || 'Loading'}.`
          : teams.length < MIN_TEAMS
            ? 'Create at least 2 teams to enable Start Auction. There is no maximum team limit.'
            : !purseLocked
              ? 'Save and apply the common purse to all teams to enable Start Auction.'
              : Number(settings?.default_purse || 0) < MIN_PURSE
                ? `Common purse must be at least ${money(MIN_PURSE)} points.`
                : 'Ready to start the auction.'}
      </p>}

      {auctionStarted && <>
        <p className="muted">Select a registered or unsold genuine player to bring them to the auction floor.</p>

        <label className="field-label">Select player
          <select
            value={current?.current_player_id || ''}
            onChange={e => auctionAction('select_player', e.target.value || null)}
            disabled={busy}
          >
            <option value="">Choose player</option>
            {genuinePlayers.filter(p => p.status === 'registered' || p.status === 'unsold').map(p => (
              <option key={p.id} value={p.id}>
                #{p.registration_no} · {p.name} · Jersey Number {p.jersey_number ?? '—'}
              </option>
            ))}
          </select>
        </label>
      </>}

      {currentPlayer && <PlayerCard
        player={currentPlayer}
        stats={stats[currentPlayer.id]}
        priceLabel="Current bid"
        price={`${money(currentBid)} PTS`}
        bidder={
          <button type="button" className="secondary" style={{ pointerEvents: 'none' }}>
            Bidder - {highestTeam?.name || 'No bids yet'}
          </button>
        }
      />}

      <h3>Tap a team to place a bid</h3>
      <p className="muted">
        Each click increases the bid by {money(BID_INCREMENT)} points.
        The first bid is {money(BASE_PRICE + BID_INCREMENT)} points.
      </p>

      <div className="bid-grid">
        {teams.map(t => {
          const isHighest = current?.highest_bid_team_id === t.id
          const canAfford = Number(t.remaining_purse || 0) >= nextBid

          return <button
            key={t.id}
            type="button"
            className={isHighest ? 'bid-card top' : 'bid-card'}
            disabled={busy || !currentPlayer || current?.status !== 'live' || !canAfford}
            onClick={() => bidForTeam(t.id)}
          >
            {t.logo_url && <img src={t.logo_url} alt="" />}
            <b>{t.name}</b>
            <span>{isHighest ? '★ Highest bidder' : 'Place bid'}</span>
            <small>Balance: {money(t.remaining_purse)} pts</small>
          </button>
        })}
      </div>

      {currentPlayer && <div className="auction-actions">
        <button
          disabled={busy || !current?.highest_bid_team_id || currentBid <= 0}
          onClick={sellPlayer}
        >
          SOLD
        </button>
        <button
          className="secondary"
          disabled={busy || !current?.current_player_id || currentBid > 0}
          onClick={() => auctionAction('mark_unsold')}
        >
          Mark Unsold
        </button>
        <button
          className="secondary"
          disabled={busy || !current?.current_player_id || currentBid > 0}
          onClick={() => auctionAction('next')}
        >
          Clear Current Player
        </button>
      </div>}
    </div>


    <div className="panel">
      <div className="row spread">
        <div>
          <h2>Player registrations</h2>
          <p className="muted">{genuinePlayers.length} genuine registrations</p>
        </div>
        <button
          className="small secondary"
          disabled={busy || players.length === 0}
          onClick={deleteAllPlayers}
        >
          Delete All Players
        </button>
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>No.</th>
              <th>Player</th>
              <th>Jersey Number</th>
              <th>Age / Role</th>
              <th>Status</th>
              <th>Swap</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {genuinePlayers.map(p => [<tr key={p.id}>
              <td>{p.registration_no}</td>
              <td>
                <div className="player-cell">
                  {p.photo_url && <img src={p.photo_url} alt="" />}
                  <b>{p.name}</b>
                </div>
              </td>
              <td>{p.jersey_number ?? '—'}</td>
              <td>{p.age} · {p.role}</td>
              <td>{p.status}</td>
              <td>
                {swapMatchesFor(p).length > 0 ? <button
                  type="button"
                  className="small secondary"
                  onClick={() => setSwapPlayerId(swapPlayerId === p.id ? null : p.id)}
                >
                  Swap ⇄
                </button> : '—'}
              </td>
              <td>
                <div className="row wrap">
                  <button className="small secondary" onClick={() => startEditPlayer(p)} disabled={busy}>
                    Edit
                  </button>
                  <button className="small secondary" onClick={() => deletePlayer(p)} disabled={busy}>
                    Delete
                  </button>
                </div>
              </td>
            </tr>,
            editingPlayer?.id === p.id && <tr key={`${p.id}-edit`}>
              <td colSpan="7">
                <div className="panel" style={{ position: 'sticky', left: 0, maxWidth: 'calc(100vw - 72px)', border: '2px solid #f5c542' }}>
        <h3>Edit Player — #{editingPlayer.registration_no}</h3>
        <p className="muted">Player photo and registration number will remain unchanged.</p>
        <form className="form" onSubmit={savePlayerEdit}>
          <label>Player name
            <input
              value={playerEditForm.name}
              onChange={e => setPlayerEditForm({ ...playerEditForm, name: e.target.value })}
              required
              maxLength="80"
            />
          </label>
          <label>Date of birth
            <input
              type="date"
              value={playerEditForm.dob}
              max={new Date().toISOString().slice(0, 10)}
              onChange={e => setPlayerEditForm({ ...playerEditForm, dob: e.target.value })}
              required
            />
          </label>
          <label>Calculated age
            <input value={ageFrom(playerEditForm.dob) === '' ? '' : `${ageFrom(playerEditForm.dob)} years`} readOnly />
          </label>
          <label>Player role
            <select
              value={playerEditForm.role}
              onChange={e => setPlayerEditForm({ ...playerEditForm, role: e.target.value })}
            >
              {roles.map(r => <option key={r}>{r}</option>)}
            </select>
          </label>
          <label>Jersey Number
            <input
              type="text"
              inputMode="numeric"
              pattern="[0-9]{1,10}"
              maxLength={10}
              value={playerEditForm.jersey_number}
              onChange={e => {
                const value = e.target.value
                if (/^[0-9]*$/.test(value)) {
                  setPlayerEditForm({ ...playerEditForm, jersey_number: value })
                }
              }}
              placeholder="Enter jersey number"
              required
            />
            <small>Leading zeros are preserved. Duplicate jersey numbers are allowed.</small>
          </label>
          <div className="row wrap">
            <button disabled={busy}>Save Player</button>
            <button type="button" className="secondary" onClick={() => setEditingPlayer(null)} disabled={busy}>
              Cancel
            </button>
          </div>
        </form>
      </div>
              </td>
            </tr>,
            swapPlayerId === p.id && swapMatchesFor(p).length > 0 && <tr key={`${p.id}-swap`}>
              <td colSpan="7">
                <div style={{ position: 'sticky', left: 0, maxWidth: 'calc(100vw - 72px)' }}>
                  {swapMatchesFor(p).map(m => <div key={m.history_id} style={{ marginBottom: 12 }}>
                    <div><b>Old:</b> {m.old_name} · {m.matches} M · {m.runs} Runs · {m.wickets} Wkts {m.linked && m.player_id === p.id && <b>✓ Linked</b>}</div>
                    <div className="row wrap" style={{ marginTop: 8 }}>
                      {[
                        ['left', `Keep Left: ${m.old_name}`],
                        ['right', `Keep Right: ${m.new_name}`],
                        ...(m.linked && m.player_id === p.id ? [['unlink', 'Unlink']] : [])
                      ].map(([side, label]) => <button
                        key={side}
                        type="button"
                        className="small secondary"
                        disabled={busy}
                        onClick={async () => {
                          if (!window.confirm(`${label}?`)) return
                          await pickHistory(p.id, m.history_id, side)
                        }}
                      >
                        {label}
                      </button>)}
                      <button type="button" className="small secondary" onClick={() => setSwapPlayerId(null)}>
                        No Swap
                      </button>
                    </div>
                  </div>)}
                </div>
              </td>
            </tr>])}
            {!genuinePlayers.length && <tr><td colSpan="6">No registrations yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
    </>}
  </section>
}

function Auction() {
  const [state, setState] = useState(null)
  const [player, setPlayer] = useState(null)
  const [teams, setTeams] = useState([])
  const [bids, setBids] = useState([])
  const [playerCounts, setPlayerCounts] = useState({})
  const stats = usePlayerStats(state?.current_player_id)

  async function load() {
    const [s, p, t, b] = await Promise.all([
      supabase.from('auction_state').select('*').eq('id', 1).maybeSingle(),
      supabase.from('players').select('*').eq('is_test', false),
      supabase.from('teams').select('*').order('name'),
      supabase.from('bids').select('*').order('created_at', { ascending: false }).limit(10)
    ])

    setState(s.data)
    setTeams(t.data || [])
    setBids(b.data || [])

    const genuinePlayers = p.data || []
    const counts = {}
    genuinePlayers.filter(x => x.status === 'sold').forEach(x => {
      if (x.sold_to_team_id) {
        counts[x.sold_to_team_id] = (counts[x.sold_to_team_id] || 0) + 1
      }
    })
    setPlayerCounts(counts)

    setPlayer(genuinePlayers.find(x => x.id === s.data?.current_player_id) || null)
  }

  useEffect(() => {
    load()
    const channel = supabase.channel('public-auction')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'auction_state' }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'players' }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'teams' }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'bids' }, load)
      .subscribe()

    return () => supabase.removeChannel(channel)
  }, [])

  const winningTeam = teams.find(t => t.id === player?.sold_to_team_id)
  const highestTeam = teams.find(t => t.id === state?.highest_bid_team_id)
  const currentBid = Number(state?.current_bid || 0)

  return <section className="stack">
    <div className="row spread">
      <div>
        <div className="eyebrow">LIVE FROM THE AUCTION FLOOR</div>
        <h1>Player Auction</h1>
      </div>
      <span className={`live-pill ${state?.status === 'live' ? '' : 'off'}`}>
        {state?.status === 'live' ? '● LIVE' : (state?.status || 'WAITING').toUpperCase()}
      </span>
    </div>

    <div className="auction-stage">
      {player ? <>
        <PlayerCard
          player={player}
          stats={stats[player.id]}
          priceLabel={player.status === 'sold' ? 'SOLD TO' : player.status === 'unsold' ? 'RESULT' : 'CURRENT BID'}
          price={player.status === 'sold'
            ? winningTeam?.name || 'Team'
            : player.status === 'unsold'
              ? 'UNSOLD'
              : `${money(currentBid || player.base_price || BASE_PRICE)} PTS`}
          bidder={player.status === 'current' &&
          <button type="button" className="secondary" style={{ pointerEvents: 'none' }}>
            Bidder - {highestTeam?.name || 'No bids yet'}
          </button>
          }
        />
      </> : <div className="waiting">
        <div>🏏</div>
        <h2>Auction will begin shortly</h2>
        <p>Player details will appear here when the management selects a player.</p>
      </div>}
    </div>

    <div className="panel">
      <h2>Registered Teams</h2>
      <div className="team-grid">
        {teams.map(t => <div className="team-card" key={t.id}>
          {t.logo_url && <img src={t.logo_url} alt={`${t.name} logo`} style={{ width: 72, height: 72, objectFit: 'contain', display: 'block', margin: '0 auto 10px' }} />}
          <b>{t.name}</b>
          <strong>{playerCounts[t.id] || 0} players</strong>
          <small>{money(t.remaining_purse)} pts remaining</small>
          {state?.highest_bid_team_id === t.id && currentBid > 0 && (
            <small>★ Current highest bidder · {money(currentBid)} pts</small>
          )}
        </div>)}
      </div>
    </div>

    <div className="panel">
      <h2>Recent bids</h2>
      {bids.length ? bids.map(b => <div className="team-line" key={b.id}>
        <span>{teams.find(t => t.id === b.team_id)?.name || 'Team'}</span>
        <b>{money(b.amount)} pts</b>
      </div>) : <p className="muted">Bidding history will appear here.</p>}
    </div>
  </section>
}

async function downloadTeamExcel(team, soldPlayers) {
  const XLSX = await import('xlsx')
  const rows = soldPlayers.map(p => ({
    'Team': team.name,
    'Registration No.': p.registration_no,
    'Player Name': p.name,
    'Jersey Number': p.jersey_number ?? '',
    'Age': p.age,
    'Role': p.role,
    'Status': p.status
  }))
  const sheet = XLSX.utils.json_to_sheet(rows)
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, sheet, 'Players')
  const filename = String(team.name || 'team').replace(/[<>:"/\\|?*]/g, '_')
  XLSX.writeFile(book, filename + '-players.xlsx')
}

function Teams() {
  const [teams, setTeams] = useState([])
  const [downloadError, setDownloadError] = useState('')

  async function load() {
    const { data } = await supabase
      .from('teams')
      .select('*,players(id,name,age,role,photo_url,status,is_test,registration_no,jersey_number)')
      .order('name')

    setTeams(data || [])
  }

  useEffect(() => {
    load()
    const c = supabase.channel('teams-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'teams' }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'players' }, load)
      .subscribe()

    return () => supabase.removeChannel(c)
  }, [])

  return <section className="stack">
    <div>
      <div className="eyebrow">SQUAD DIRECTORY</div>
      <h1>Teams & Players</h1>
      {downloadError && <div className="notice">{downloadError}</div>}
    </div>

    {teams.map(t => {
      const soldPlayers = (t.players || [])
        .filter(p => p.status === 'sold' && !p.is_test)
        .sort((a, b) => Number(a.registration_no || 0) - Number(b.registration_no || 0))

      return <div className="panel" key={t.id}>
        <div className="row spread">
          <div className="row" style={{ alignItems: 'center', gap: 12 }}>
            {t.logo_url
              ? <img src={t.logo_url} alt={`${t.name} logo`} style={{ width: 64, height: 64, objectFit: 'contain', borderRadius: 8 }} />
              : <span style={{ fontSize: 32 }}>🏏</span>}
            <h2>{t.name}</h2>
          </div>
          <div className="team-export">
            <b>{soldPlayers.length} players</b>
            <button
              type="button"
              className="small secondary"
              disabled={!soldPlayers.length}
              onClick={async () => {
                setDownloadError('')
                try {
                  await downloadTeamExcel(t, soldPlayers)
                } catch (err) {
                  setDownloadError(err.message || 'Excel download failed.')
                }
              }}
            >
              Download Team
            </button>
          </div>
        </div>

        <div className="squad">
          {soldPlayers.map(p => <div className="squad-card" key={p.id}>
            {p.photo_url
              ? <img src={p.photo_url} alt={p.name} />
              : <span className="no-photo">🏏</span>}
            <div>
              <b>{p.name}</b>
              <span>#{p.jersey_number ?? '—'}</span>
              <small>{p.role}</small>
            </div>
          </div>)}
        </div>

        {!soldPlayers.length && <p className="muted">No players assigned yet.</p>}
      </div>
    })}
  </section>
}

export default function App() {
  return <Layout>
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/register" element={<Register />} />
      <Route path="/admin" element={<Admin />} />
      <Route path="/auction" element={<Auction />} />
      <Route path="/teams" element={<Teams />} />
      <Route path="*" element={<Navigate to="/" />} />
    </Routes>
  </Layout>
}