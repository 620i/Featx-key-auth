/**
 * Featx Unified Server - ATUALIZADO
 * Processa OAuth2, gerencia logins e serve mods.json para o Launcher
 */

try { require('dotenv').config() } catch (_) {}

const express = require('express')
const fs      = require('fs')
const path    = require('path')
const jwt     = require('jsonwebtoken')
const https   = require('https')
const crypto  = require('crypto')

let _bot = null
function getBot() {
  if (!_bot) { try { _bot = require('./bot') } catch (_) {} }
  return _bot
}

async function sendLog(tipo, titulo, campos = [], context = 'painel') {
  try {
    const bot = getBot()
    if (!bot?.sendLog) return
    let targetChannel = context === 'painel' ? (process.env.REGISTRO_CHANNEL_ID || process.env.LOG_CHANNEL_ID) : process.env.LOG_CHANNEL_ID
    await bot.sendLog(tipo, titulo, campos, null, targetChannel)
  } catch (_) {}
}

const app  = express()
const PORT = process.env.PORT || 3000
const JWT_SECRET  = process.env.JWT_SECRET  || 'TROQUE_ESSE_SEGREDO'
const JWT_EXPIRES = process.env.JWT_EXPIRES || '24h'

const DISCORD_CLIENT_ID     = process.env.CLIENT_ID             || ''
const DISCORD_CLIENT_SECRET = process.env.DISCORD_CLIENT_SECRET || ''
const REDIRECT_URI          = process.env.DISCORD_REDIRECT_URI || 'https://auth.featx.lat/api/auth/discord/callback'

// Usa process.cwd() ou __dirname dependendo do ambiente, mas garante que seja no diretório do servidor
const BASE_DIR = __dirname;
const MODS_USERS_FILE   = path.resolve(BASE_DIR, 'users_mods.json')
const PAINEL_USERS_FILE = path.resolve(BASE_DIR, 'users_painel.json')
const MODS_JSON_FILE    = path.resolve(BASE_DIR, 'mods.json')

const GUILD_1_ID = process.env.GUILD_1_ID || ''
const GUILD_2_ID = process.env.GUILD_2_ID || ''

app.use(express.json())
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  if (req.method === 'OPTIONS') return res.sendStatus(204)
  next()
})

function loadUsers(filePath) {
  try {
    if (!fs.existsSync(filePath)) {
        fs.writeFileSync(filePath, JSON.stringify({ users: [] }, null, 2))
    }
    const content = fs.readFileSync(filePath, 'utf8')
    return JSON.parse(content || '{"users":[]}')
  } catch (e) {
    console.error(`[Users] Erro ao carregar ${path.basename(filePath)}:`, e.message)
    return { users: [] }
  }
}

function saveUsers(filePath, data) {
  try {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2))
  } catch (e) {
    console.error(`[Users] Erro ao salvar arquivo em: ${filePath}`);
    console.error(`[Users] Erro detalhado:`, e.message);
  }
}

function gerarPin() {
  if (Math.random() < 0.5) return String(Math.floor(1000 + Math.random() * 9000))
  return String(Math.floor(100000 + Math.random() * 900000))
}

function getClientIp(req) {
  return req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket?.remoteAddress || 'desconhecido'
}

function discordTokenExchange(code) {
  return new Promise((resolve, reject) => {
    const body = new URLSearchParams({
      client_id: DISCORD_CLIENT_ID, client_secret: DISCORD_CLIENT_SECRET,
      grant_type: 'authorization_code', code, redirect_uri: REDIRECT_URI,
    }).toString()
    const req = https.request({
      hostname: 'discord.com', path: '/api/v10/oauth2/token', method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body) },
    }, res => {
      let data = ''
      res.on('data', c => (data += c))
      res.on('end', () => { try { resolve(JSON.parse(data)) } catch (e) { reject(e) } })
    })
    req.on('error', reject)
    req.write(body)
    req.end()
  })
}

function discordGetUser(accessToken) {
  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: 'discord.com', path: '/api/v10/users/@me', method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    }, res => {
      let data = ''
      res.on('data', c => (data += c))
      res.on('end', () => { try { resolve(JSON.parse(data)) } catch (e) { reject(e) } })
    })
    req.on('error', reject)
    req.end()
  })
}

// ─── Endpoint para o Launcher baixar o mods.json ──────────────────────────
app.get('/api/mods/config', (req, res) => {
  if (!fs.existsSync(MODS_JSON_FILE)) return res.status(404).json({ error: 'Arquivo mods.json não encontrado.' })
  const mods = fs.readFileSync(MODS_JSON_FILE, 'utf8')
  res.setHeader('Content-Type', 'application/json')
  res.send(mods)
})

// OAuth2 Callback com tela Featx e envio de credenciais
app.get('/api/auth/discord/callback', async (req, res) => {
  const { code, state } = req.query
  const ip = getClientIp(req)
  if (!code) return res.status(400).send('Código ausente.')

  try {
    const tokenData = await discordTokenExchange(code)
    const discordUser = await discordGetUser(tokenData.access_token)
    const bot = getBot()
    
    const isLauncher = state && state.includes('launcher')
    const targetFile = isLauncher ? MODS_USERS_FILE : PAINEL_USERS_FILE
    const context    = isLauncher ? 'mods' : 'painel'
    const guildId    = isLauncher ? GUILD_1_ID : GUILD_2_ID
    
    let channelId = ''
    if (state && state.includes(':')) {
        const parts = state.split(':')
        if (parts.length >= 3) channelId = parts[2]
    }

    const data = loadUsers(targetFile)
    let user = data.users.find(u => u.discord_id === discordUser.id)
    let finalPin = ''
    let isNewUser = false

    if (!user) {
      isNewUser = true
      finalPin = gerarPin()
      const avatar = isLauncher && discordUser.avatar 
        ? `https://cdn.discordapp.com/avatars/${discordUser.id}/${discordUser.avatar}.png`
        : null;
      user = {
        username: discordUser.username,
        pin: finalPin,
        discord_id: discordUser.id,
        avatar_url: avatar,
        plan: 'free',
        active: true,
        hwid: null,
        criado_em: new Date().toISOString()
      }
      data.users.push(user)
      saveUsers(targetFile, data)
    } else {
      finalPin = user.pin
    }

    sendLog('ok', `Login/Registro (${isLauncher ? 'Launcher' : 'Painel'})`, [
      { name: '👤 Usuário', value: discordUser.username, inline: true },
      { name: '🌐 IP',      value: ip,       inline: true }
    ], context)

    // ─── Enviar credenciais por DM (apenas novo usuário) ─────────────────
    let dmBloqueada = false
    if (isNewUser && bot?.client?.isReady?.()) {
      try {
        const { EmbedBuilder } = require('discord.js')
        const dmUser  = await bot.client.users.fetch(discordUser.id, { force: true })
        const dmEmbed = new EmbedBuilder()
          .setColor(0x5865F2)
          .setTitle('<:aproved:1507568227704901753> Conta Criada — Featx ' + (isLauncher ? 'Launcher' : 'Painel'))
          .setDescription('> Use essas credenciais para entrar.\n> Não compartilhe sua senha com ninguém.')
          .addFields(
            { name: '<:user:1507361542213992478> Username', value: `\`${discordUser.username}\``, inline: true },
            { name: '<:Repair:1507360906030481548> Senha',  value: `||\`${finalPin}\`||`,     inline: true },
            { name: '<:logs:1507373919051714690> Plano',    value: user.plan || 'free',               inline: true },
          )
          .setTimestamp()
          .setFooter({ text: 'Featx ' + (isLauncher ? 'Launcher' : 'Painel') })
        await dmUser.send({ embeds: [dmEmbed] })
        console.log(`[OAuth] 📨 DM enviada para ${discordUser.username}`)
        sendLog('ok', 'DM Enviada', [
          { name: '👤 Discord', value: discordUser.username, inline: true },
        ], context)
      } catch (dmErr) {
        const bloqueada = dmErr?.code === 50007 || (dmErr?.message || '').includes('Cannot send messages')
        dmBloqueada = bloqueada
        console.warn(`[OAuth] ⚠️ DM falhou para ${discordUser.username}:`, bloqueada ? 'DM bloqueada' : dmErr.message)
        sendLog('aviso', 'DM Bloqueada — Tentando Canal', [
          { name: '👤 Discord', value: discordUser.username, inline: true },
          { name: '❌ Motivo',  value: bloqueada ? 'DM bloqueada pelo usuário.' : dmErr.message, inline: false },
        ], context)

        // ─── Ghost message no canal se DM bloqueada ──────────────────────
        if (bloqueada && channelId && bot?.client?.isReady?.()) {
          try {
            const { EmbedBuilder } = require('discord.js')
            const canal = await bot.client.channels.fetch(channelId).catch(() => null)
            if (canal?.isTextBased?.()) {
              const ghostEmbed = new EmbedBuilder()
                .setColor(0x5865F2)
                .setTitle('🔑 Suas Credenciais — Featx ' + (isLauncher ? 'Launcher' : 'Painel'))
                .setDescription(`> Suas DMs estão bloqueadas, então suas credenciais estão aqui.\n> **Só você está vendo esta mensagem.** Não compartilhe com ninguém.`)
                .addFields(
                  { name: '<:user:1507361542213992478> Username', value: `\`${discordUser.username}\``, inline: true },
                  { name: '<:Repair:1507360906030481548> Senha',  value: `||\`${finalPin}\`||`,     inline: true },
                )
                .setTimestamp()
                .setFooter({ text: 'Featx ' + (isLauncher ? 'Launcher' : 'Painel') + ' • Apenas você pode ver isso' })

              const msg = await canal.send({
                content: `<@${discordUser.id}>`,
                embeds: [ghostEmbed],
              })
              setTimeout(() => msg.delete().catch(() => {}), 30_000)
              console.log(`[OAuth] 👻 Ghost no canal ${channelId} para ${discordUser.username}`)
              sendLog('aviso', 'Credenciais via Ghost Message', [
                { name: '👤 Discord', value: discordUser.username, inline: true },
                { name: '📢 Canal',   value: `<#${channelId}>`,                          inline: true },
              ], context)
            }
          } catch (ghostErr) {
            console.warn(`[OAuth] ⚠️ Ghost falhou no canal ${channelId}:`, ghostErr.message)
          }
        }
      }
    }

    // ─── Gera JWT ───────────────────────────────────────────────────────
    const fresh = loadUsers(targetFile).users.find(u => u.discord_id === discordUser.id) || user
    const token = jwt.sign(
      { username: fresh.username, hwid: fresh.hwid || '', plan: fresh.plan || 'free', discord_id: discordUser.id },
      JWT_SECRET, { expiresIn: JWT_EXPIRES }
    )

    console.log(`[OAuth] ✅ Login: ${fresh.username} (${discordUser.id}) IP=${ip}`)
    sendLog('info', 'Login via Discord OAuth', [
      { name: '👤 Usuário', value: fresh.username,            inline: true },
      { name: '📦 Plano',   value: fresh.plan || 'free',      inline: true },
      { name: '🌐 IP',      value: ip,                        inline: true },
      { name: '🖥️ HWID',   value: fresh.hwid ? `\`${fresh.hwid.substring(0,16)}…\`` : 'Não vinculado', inline: false },
    ], context)

    // ─── Tela HTML Featx com animações ──────────────────────────────────
    const acceptsHtml = (req.headers.accept || '').includes('text/html')
    if (acceptsHtml) {
      const avatarUrl = fresh.avatar_url || ''

      let guildName = 'Featx'
      let guildIconUrl = ''
      try {
        const botClient = getBot()?.client
        if (botClient?.isReady?.() && guildId) {
          const guild = await botClient.guilds.fetch(guildId).catch(() => null)
          if (guild) {
            guildName = guild.name
            const iconHash = guild.icon
            if (iconHash) {
              const ext = iconHash.startsWith('a_') ? 'gif' : 'png'
              guildIconUrl = `https://cdn.discordapp.com/icons/${guildId}/${iconHash}.${ext}?size=128`
            }
          }
        }
      } catch (_) {}

      const payload = JSON.stringify({
        token,
        user: { username: fresh.username, plan: fresh.plan || 'free', discord_id: discordUser.id, avatar_url: avatarUrl }
      })
      
      return res.send(`<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Featx — Autenticado</title>
<style>
  @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap');
  *{margin:0;padding:0;box-sizing:border-box}
  :root{
    --bg:#0d0d0f;--surface:#141416;--border:#1e1e24;
    --blue:#5865f2;--blue-dim:#3d44b0;--green:#23d18b;--text:#e8e8f0;--muted:#6b6b80;
  }
  body{font-family:'Inter',sans-serif;background:var(--bg);color:var(--text);min-height:100vh;display:flex;align-items:center;justify-content:center;overflow:hidden;}
  .bg-glow{position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);width:600px;height:600px;border-radius:50%;background:radial-gradient(circle,rgba(88,101,242,.12) 0%,transparent 70%);pointer-events:none;z-index:0;animation:pulse-glow 3s ease-in-out infinite;}
  .bg-particles{position:fixed;inset:0;pointer-events:none;z-index:0;}
  .particle{position:absolute;border-radius:50%;animation:float linear infinite;opacity:0;}
  .card{position:relative;z-index:1;background:var(--surface);border:1px solid var(--border);border-radius:20px;padding:2.5rem 2.8rem;width:min(400px,92vw);text-align:center;animation:card-in .6s cubic-bezier(.34,1.56,.64,1) both;box-shadow:0 0 0 1px rgba(88,101,242,.08),0 24px 60px rgba(0,0,0,.6);}
  .card::before{content:'';position:absolute;inset:0;border-radius:20px;background:linear-gradient(135deg,rgba(88,101,242,.06),transparent 60%);pointer-events:none;}
  .guild-top{display:flex;flex-direction:column;align-items:center;gap:.55rem;margin:0 auto 1.2rem;animation:icon-pop .5s cubic-bezier(.34,1.56,.64,1) .2s both;}
  .guild-top-icon{width:80px;height:80px;border-radius:50%;object-fit:cover;border:2.5px solid rgba(88,101,242,.5);box-shadow:0 0 0 6px rgba(88,101,242,.08),0 8px 32px rgba(0,0,0,.4);}
  .guild-top-name{font-size:1.1rem;font-weight:700;color:var(--text);letter-spacing:-.01em;}
  .title{font-size:.8rem;font-weight:500;letter-spacing:.04em;text-transform:uppercase;color:var(--muted);margin-bottom:1.2rem;}
  .subtitle{font-size:.85rem;color:var(--muted);line-height:1.6;animation:fade-up .4s ease .4s both;}
  .subtitle strong{color:rgba(255,255,255,.6)}
  .badge-row{display:flex;gap:.6rem;justify-content:center;margin:1.4rem 0;animation:fade-up .4s ease .5s both;flex-wrap:wrap;}
  .badge{display:inline-flex;align-items:center;gap:.4rem;padding:.3rem .75rem;border-radius:999px;font-size:.75rem;font-weight:600;}
  .badge-user{background:rgba(88,101,242,.15);border:1px solid rgba(88,101,242,.3);color:#8b95f7}
  .badge-dm{background:rgba(35,209,139,.1);border:1px solid rgba(35,209,139,.25);color:#23d18b}
  .badge-warn{background:rgba(254,215,92,.1);border:1px solid rgba(254,215,92,.25);color:#fee75c}
  .close-bar-wrap{margin-top:1.6rem;animation:fade-up .4s ease .7s both;}
  .close-label{font-size:.72rem;color:var(--muted);margin-bottom:.5rem}
  .close-bar-bg{height:3px;background:var(--border);border-radius:999px;overflow:hidden;}
  .close-bar{height:100%;width:0%;background:linear-gradient(90deg,var(--blue),var(--green));border-radius:999px;animation:fill-bar 2s linear 1s forwards;}
  @keyframes card-in{from{opacity:0;transform:translateY(24px) scale(.96)}to{opacity:1;transform:none}}
  @keyframes icon-pop{from{opacity:0;transform:scale(.5)}to{opacity:1;transform:scale(1)}}
  @keyframes fade-up{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
  @keyframes fill-bar{from{width:0%}to{width:100%}}
  @keyframes float{0%{transform:translateY(0) translateX(0);opacity:0}10%{opacity:1}90%{opacity:.4}100%{transform:translateY(-120vh) translateX(20px);opacity:0}}
  @keyframes pulse-glow{0%,100%{opacity:.6;transform:translate(-50%,-50%) scale(1)}50%{opacity:1;transform:translate(-50%,-50%) scale(1.08)}}
</style>
</head>
<body>
<div class="bg-glow"></div>
<div class="bg-particles" id="particles"></div>
<div class="card">
  <div class="guild-top">
    ${guildIconUrl ? `<img class="guild-top-icon" src="${guildIconUrl}" alt="${guildName}">` : ''}
    <div class="guild-top-name">${guildName}</div>
  </div>
  <div class="title">Autenticado com sucesso</div>
  <div class="badge-row">
    <span class="badge badge-user">
      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="8" r="4"/><path d="M4 20c0-4 3.6-7 8-7s8 3 8 7"/></svg>
      ${fresh.username}
    </span>
    ${isNewUser
      ? (dmBloqueada
          ? '<span class="badge badge-warn">⚠️ DM bloqueada</span>'
          : '<span class="badge badge-dm">✓ Credenciais enviadas por DM</span>')
      : '<span class="badge badge-dm">✓ Bem-vindo de volta</span>'
    }
  </div>
  <p class="subtitle">
    ${isNewUser && dmBloqueada
      ? 'Suas DMs estão bloqueadas. <strong>Ative as DMs do servidor</strong> e entre em contato com o administrador.'
      : 'Pode fechar esta janela.<br>Você já está autenticado.'
    }
  </p>
  <div class="close-bar-wrap">
    <div class="close-label">Fechando automaticamente…</div>
    <div class="close-bar-bg"><div class="close-bar"></div></div>
  </div>
</div>
<script>
const container = document.getElementById('particles');
for(let i=0;i<18;i++){
  const p = document.createElement('div');
  p.className = 'particle';
  const size = Math.random()*3+1.5;
  p.style.cssText = 'width:'+size+'px;height:'+size+'px;left:'+(Math.random()*100)+'%;bottom:'+(Math.random()*20-10)+'%;background:'+(Math.random()>.5?'#5865f2':'#23d18b')+';animation-duration:'+(Math.random()*8+6)+'s;animation-delay:'+(Math.random()*5)+'s';
  container.appendChild(p);
}
const data=${payload};
if(window.opener){
  window.opener.postMessage({type:'DISCORD_AUTH_SUCCESS',...data},'*');
  setTimeout(()=>window.close(),3000);
} else {
  try{window.location.href='featx://auth?token='+encodeURIComponent(data.token)+'&username='+encodeURIComponent(data.user.username)+'&plan='+encodeURIComponent(data.user.plan);}catch(e){}
}
</script>
</body></html>
`)
    }

    return res.json({
      token,
      user: {
        username:   fresh.username,
        plan:       fresh.plan || 'free',
        discord_id: discordUser.id,
        avatar_url: fresh.avatar_url || null,
      }
    })

  } catch (err) {
    console.error('[OAuth] ❌ Erro interno:', err.message)
    sendLog('erro', 'Erro Interno no OAuth', [
      { name: '❌ Erro', value: err.message, inline: false },
    ])
    return res.status(500).json({ error: 'Erro interno: ' + err.message })
  }
})

// Login Routes
// ─── Endpoint para validar token salvo localmente ──────────────────────────
app.get('/api/mods/validate', (req, res) => {
  const header = req.headers['authorization'] || ''
  const token  = header.startsWith('Bearer ') ? header.slice(7) : null
  if (!token) return res.status(401).json({ valid: false })
  try {
    const payload = jwt.verify(token, JWT_SECRET)
    const data = loadUsers(MODS_USERS_FILE)
    const user = data.users.find(u => u.username === payload.username)
    if (!user || !user.active) return res.status(401).json({ valid: false })
    res.json({
      valid: true,
      username: user.username,
      plan: user.plan || 'free',
      discord_id: user.discord_id || null,
      avatar_url: user.avatar_url || null
    })
  } catch (e) { res.status(401).json({ valid: false }) }
})

app.get('/api/validate', (req, res) => {
  const header = req.headers['authorization'] || ''
  const token  = header.startsWith('Bearer ') ? header.slice(7) : null
  if (!token) return res.status(401).json({ valid: false })
  try {
    const payload = jwt.verify(token, JWT_SECRET)
    const file = payload.type === 'mods' ? MODS_USERS_FILE : PAINEL_USERS_FILE
    const data = loadUsers(file)
    const user = data.users.find(u => u.username === payload.username)
    if (!user || !user.active) return res.status(401).json({ valid: false })
    res.json({
      valid: true,
      username: user.username,
      plan: user.plan || 'free',
      discord_id: user.discord_id || null,
      avatar_url: user.avatar_url || null
    })
  } catch (e) { res.status(401).json({ valid: false }) }
})

app.post('/api/mods/login', (req, res) => {
  const { username, pin, hwid } = req.body
  const data = loadUsers(MODS_USERS_FILE)
  const user = data.users.find(u => u.username.toLowerCase() === username.toLowerCase())
  if (!user || String(user.pin) !== String(pin)) return res.status(401).json({ error: 'Usuário ou PIN incorretos.' })
  if (user.hwid && user.hwid !== hwid) return res.status(403).json({ error: 'Conta vinculada a outro PC.' })
  if (!user.hwid) { user.hwid = hwid; saveUsers(MODS_USERS_FILE, data); }
  const token = jwt.sign({ username: user.username, hwid, type: 'mods' }, JWT_SECRET, { expiresIn: JWT_EXPIRES })
  res.json({ token, user: { username: user.username, plan: user.plan, discord_id: user.discord_id || null, avatar_url: user.avatar_url || null } })
})

app.post('/api/login', (req, res) => {
  const { username, pin, hwid } = req.body
  const data = loadUsers(PAINEL_USERS_FILE)
  const user = data.users.find(u => u.username.toLowerCase() === username.toLowerCase())
  if (!user || String(user.pin) !== String(pin)) return res.status(401).json({ error: 'Usuário ou PIN incorretos.' })
  const token = jwt.sign({ username: user.username, hwid, type: 'painel' }, JWT_SECRET, { expiresIn: JWT_EXPIRES })
  res.json({ token, user: { username: user.username, plan: user.plan || 'free', discord_id: user.discord_id || null, avatar_url: user.avatar_url || null } })
})

const farmManager = require('./farmManager')
function authPainel(req, res, next) {
  const header = req.headers['authorization'] || ''
  const token  = header.startsWith('Bearer ') ? header.slice(7) : null
  if (!token) return res.sendStatus(401)
  try { 
    const payload = jwt.verify(token, JWT_SECRET)
    if (payload.type !== 'painel') return res.sendStatus(401)
    req.user = payload
    next()
  } catch (e) { res.sendStatus(401) }
}

app.post('/api/farm/start', authPainel, async (req, res) => {
  const { token, guildId, channelId } = req.body
  const result = await farmManager.startFarm(req.user.username, token, guildId, channelId)
  res.json(result.ok ? { success: true } : { error: result.error })
})

app.post('/api/farm/stop', authPainel, async (req, res) => {
  const result = await farmManager.stopFarm(req.user.username)
  res.json(result.ok ? { success: true } : { error: result.error })
})

app.get('/api/farm/status', authPainel, (req, res) => { res.json(farmManager.getStatus(req.user.username)) })

app.listen(PORT, () => console.log(`[Unified Server] Rodando na porta ${PORT}`))
