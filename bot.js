/**
 * Featx Sistema - Bot Discord APRIMORADO
 * Com gerenciamento de cargos, sincronização periódica e automação completa
 */

const {
  Client, GatewayIntentBits, SlashCommandBuilder,
  REST, Routes, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags
} = require('discord.js')
const fs    = require('fs')
const path  = require('path')

const BOT_TOKEN  = process.env.BOT_TOKEN  || ''
const CLIENT_ID  = process.env.CLIENT_ID  || ''
const GUILD_1_ID = process.env.GUILD_1_ID || ''
const ROLE_1_ID  = process.env.ROLE_1_ID  || ''
const GUILD_2_ID = process.env.GUILD_2_ID || ''
const ROLE_2_ID  = process.env.ROLE_2_ID  || ''
const ADMIN_IDS  = (process.env.ADMIN_IDS || '').split(',').filter(Boolean)
const REDIRECT_URI = process.env.DISCORD_REDIRECT_URI || ''
const LOG_CHANNEL_ID = process.env.LOG_CHANNEL_ID || ''

const client = new Client({ 
  intents: [
    GatewayIntentBits.Guilds, 
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.DirectMessages
  ] 
})

// Emojis Personalizados (Estilo Featx)
const EMOJIS = {
    SUCCESS: '<:aproved:1507568227704901753>',
    ERROR: '<a:negado:1507359116887330847>',
    USER: '<:user:1507361542213992478>',
    LOCK: '<:Repair:1507360906030481548>',
    PLAN: '<:logs:1507373919051714690>',
    INFO: '<:winfor:1427605334209335308>',
    DISCORD: '<:wdiscord:1370902183083773993>',
    SETTINGS: '<:roles:1507568749417599046>'
}

async function sendLog(tipo, titulo, campos = [], cor = null, customChannelId = null) {
  try {
    if (!client.isReady()) return
    const targetId = customChannelId || LOG_CHANNEL_ID
    if (!targetId) return
    const canal = await client.channels.fetch(targetId).catch(() => null)
    if (!canal?.isTextBased()) return
    
    const cores = { ok: 0x57F287, erro: 0xED4245, aviso: 0xFEE75C, info: 0x5865F2 }
    const icones = { ok: EMOJIS.SUCCESS, erro: EMOJIS.ERROR, aviso: '⚠️', info: EMOJIS.INFO }
    
    const embed = new EmbedBuilder()
      .setColor(cor ?? cores[tipo] ?? 0x5865F2)
      .setTitle(`${icones[tipo] || ''} ${titulo}`)
      .setTimestamp()
      .setFooter({ text: 'Featx Sistema • Logs de Atividade', iconURL: client.user.displayAvatarURL() })
    
    if (campos.length > 0) embed.addFields(campos)
    await canal.send({ embeds: [embed] })
  } catch (_) {}
}

const MODS_USERS_FILE   = path.resolve(__dirname, 'users_mods.json')
const PAINEL_USERS_FILE = path.resolve(__dirname, 'users_painel.json')

function loadUsers(filePath) {
  try {
    if (!fs.existsSync(filePath)) {
        fs.writeFileSync(filePath, JSON.stringify({ users: [] }, null, 2))
    }
    const content = fs.readFileSync(filePath, 'utf8')
    return JSON.parse(content || '{"users":[]}')
  } catch (e) {
    console.error(`[Bot Users] Erro ao carregar ${path.basename(filePath)}:`, e.message)
    return { users: [] }
  }
}

function saveUsers(filePath, data) {
  try {
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2))
  } catch (e) {
    console.error(`[Bot Users] Erro ao salvar ${path.basename(filePath)}:`, e.message)
  }
}

function buildOAuthUrl(context = 'launcher', channelId = '') {
  const params = new URLSearchParams({
    client_id: CLIENT_ID, redirect_uri: REDIRECT_URI, response_type: 'code',
    scope: 'identify', state: `featx:${context}${channelId ? ':' + channelId : ''}`,
  })
  return `https://discord.com/api/oauth2/authorize?${params}`
}

// ─── Gerenciar Cargos ───────────────────────────────────────────────────────
async function gerenciarCargo(guildId, roleId, userId, acao = 'add') {
  if (!guildId || !roleId) return { ok: false, msg: 'Guild/Role não configurado' }
  try {
    const guild = await client.guilds.fetch(guildId)
    const member = await guild.members.fetch(userId).catch(() => null)
    if (!member) return { ok: false, msg: 'Membro não encontrado' }

    if (acao === 'add') {
      if (member.roles.cache.has(roleId)) return { ok: true, msg: 'Cargo já atribuído' }
      await member.roles.add(roleId)
      return { ok: true, msg: 'Cargo adicionado' }
    } else if (acao === 'remove') {
      if (!member.roles.cache.has(roleId)) return { ok: true, msg: 'Cargo já removido' }
      await member.roles.remove(roleId)
      return { ok: true, msg: 'Cargo removido' }
    }
  } catch (e) {
    console.warn(`[Bot] Erro ao gerenciar cargo:`, e.message)
    return { ok: false, msg: e.message }
  }
}

// ─── Sincronizar Acesso (Periódico) ─────────────────────────────────────────
async function syncAccessAll() {
  try {
    for (const filePath of [MODS_USERS_FILE, PAINEL_USERS_FILE]) {
      const data = loadUsers(filePath)
      const isLauncher = filePath.includes('mods')
      const guildId = isLauncher ? GUILD_1_ID : GUILD_2_ID
      const roleId = isLauncher ? ROLE_1_ID : ROLE_2_ID

      if (!guildId || !roleId) continue

      const guild = await client.guilds.fetch(guildId).catch(() => null)
      if (!guild) continue

      for (let i = 0; i < data.users.length; i++) {
        const user = data.users[i]
        if (!user.discord_id) continue

        try {
          const member = await guild.members.fetch(user.discord_id).catch(() => null)
          const temCargo = member?.roles.cache.has(roleId)

          if (!temCargo && user.active) {
            // Perdeu cargo - desativar
            data.users[i].active = false
            data.users[i].bloqueado_motivo = 'Saiu do servidor ou perdeu o cargo.'
            console.log(`[Bot] Usuário ${user.username} desativado (sem cargo)`)
            sendLog('aviso', 'Usuário Desativado', [
              { name: `${EMOJIS.USER} Usuário`, value: user.username, inline: true },
              { name: '⛔ Motivo', value: 'Perdeu o cargo', inline: false },
            ])
          } else if (temCargo && !user.active && user.bloqueado_motivo?.includes('cargo')) {
            // Recuperou cargo - reativar
            data.users[i].active = true
            data.users[i].bloqueado_motivo = null
            console.log(`[Bot] Usuário ${user.username} reativado (cargo recuperado)`)
            sendLog('ok', 'Usuário Reativado', [
              { name: `${EMOJIS.USER} Usuário`, value: user.username, inline: true },
            ])
          }
        } catch (e) {
          console.warn(`[Bot] Erro ao sincronizar acesso de ${user.username}:`, e.message)
        }
      }

      saveUsers(filePath, data)
    }
  } catch (e) {
    console.error(`[Bot] Erro em syncAccessAll:`, e.message)
  }
}

// ─── Sincronizar avatar do usuário ─────────────────────────────────────────
async function syncUserAvatar(discordId) {
  try {
    const user = await client.users.fetch(discordId, { force: true }).catch(() => null)
    if (!user) return
    
    const avatarUrl = user.displayAvatarURL({ extension: 'png', size: 256 })
    
    // Sincronizar em ambos os arquivos
    for (const filePath of [MODS_USERS_FILE, PAINEL_USERS_FILE]) {
      const data = loadUsers(filePath)
      const userIdx = data.users.findIndex(u => u.discord_id === discordId)
      if (userIdx !== -1) {
        data.users[userIdx].avatar_url = avatarUrl
        saveUsers(filePath, data)
      }
    }
  } catch (e) {
    console.warn(`[Bot] Erro ao sincronizar avatar ${discordId}:`, e.message)
  }
}

async function checkUserAccess(discordId) {
  if (!client.isReady()) return { ok: false, reason: 'Bot offline' }
  const pairs = []
  if (GUILD_1_ID && ROLE_1_ID) pairs.push({ guildId: GUILD_1_ID, roleId: ROLE_1_ID })
  if (GUILD_2_ID && ROLE_2_ID) pairs.push({ guildId: GUILD_2_ID, roleId: ROLE_2_ID })
  for (const { guildId, roleId } of pairs) {
    try {
      const guild = await client.guilds.fetch(guildId)
      const member = await guild.members.fetch(discordId).catch(() => null)
      if (member?.roles.cache.has(roleId)) return { ok: true }
    } catch (_) {}
  }
  return { ok: false, reason: 'Sem cargo autorizado.' }
}

const commands = [
  new SlashCommandBuilder().setName('embed').setDescription('Posta o embed de autorização')
    .addStringOption(o => o.setName('contexto').setDescription('Sistema').setRequired(true)
      .addChoices({ name: 'Launcher (Mods)', value: 'launcher' }, { name: 'Painel (Farm)', value: 'painel' })),
  new SlashCommandBuilder().setName('listar').setDescription('Lista usuários')
    .addStringOption(o => o.setName('sistema').setDescription('Sistema').setRequired(true)
      .addChoices({ name: 'Launcher (Mods)', value: 'launcher' }, { name: 'Painel (Farm)', value: 'painel' })),
  new SlashCommandBuilder().setName('remover').setDescription('Remove um usuário')
    .addStringOption(o => o.setName('sistema').setDescription('Sistema').setRequired(true)
      .addChoices({ name: 'Launcher (Mods)', value: 'launcher' }, { name: 'Painel (Farm)', value: 'painel' }))
    .addStringOption(o => o.setName('usuario').setDescription('Nome de usuário').setRequired(true)),
  new SlashCommandBuilder().setName('registrar').setDescription('Registra um novo usuário manualmente')
    .addStringOption(o => o.setName('sistema').setDescription('Sistema').setRequired(true)
      .addChoices({ name: 'Launcher (Mods)', value: 'launcher' }, { name: 'Painel (Farm)', value: 'painel' }))
    .addStringOption(o => o.setName('usuario').setDescription('Nome de usuário').setRequired(true))
    .addStringOption(o => o.setName('plano').setDescription('Plano do usuário').setRequired(false)
      .addChoices({ name: 'free', value: 'free' }, { name: 'premium', value: 'premium' }, { name: 'vip', value: 'vip' }))
    .addUserOption(o => o.setName('discord').setDescription('Usuário Discord (opcional)').setRequired(false)),
  new SlashCommandBuilder().setName('resethwid').setDescription('Reseta o HWID de um usuário')
    .addStringOption(o => o.setName('sistema').setDescription('Sistema').setRequired(true)
      .addChoices({ name: 'Launcher (Mods)', value: 'launcher' }, { name: 'Painel (Farm)', value: 'painel' }))
    .addStringOption(o => o.setName('usuario').setDescription('Nome de usuário').setRequired(true)),
  new SlashCommandBuilder().setName('info').setDescription('Mostra informações de um usuário')
    .addStringOption(o => o.setName('sistema').setDescription('Sistema').setRequired(true)
      .addChoices({ name: 'Launcher (Mods)', value: 'launcher' }, { name: 'Painel (Farm)', value: 'painel' }))
    .addStringOption(o => o.setName('usuario').setDescription('Nome de usuário').setRequired(true)),
]

client.once('ready', async () => {
  console.log(`[Bot] Online: ${client.user.tag}`)
  const rest = new REST({ version: '10' }).setToken(BOT_TOKEN)
  await rest.put(Routes.applicationCommands(CLIENT_ID), { body: commands.map(c => c.toJSON()) }).catch(() => {})
  
  // Sincronizar acesso periodicamente (a cada 10 minutos)
  setInterval(syncAccessAll, 10 * 60 * 1000)
  // Sincronizar acesso imediatamente ao iniciar
  await syncAccessAll()
})

// ─── Eventos de atualização de membros ─────────────────────────────────────
client.on('guildMemberRemove', async (member) => {
  try {
    // Desativar usuário quando removido do servidor
    for (const filePath of [MODS_USERS_FILE, PAINEL_USERS_FILE]) {
      const data = loadUsers(filePath)
      const userIdx = data.users.findIndex(u => u.discord_id === member.id)
      if (userIdx !== -1) {
        data.users[userIdx].active = false
        data.users[userIdx].bloqueado_motivo = 'Removido do servidor'
        saveUsers(filePath, data)
        console.log(`[Bot] Usuário ${data.users[userIdx].username} desativado (removido do servidor)`)
        sendLog('erro', 'Usuário Removido do Servidor', [
          { name: `${EMOJIS.USER} Usuário`, value: data.users[userIdx].username, inline: true },
        ])
      }
    }
  } catch (e) {
    console.warn(`[Bot] Erro ao processar guildMemberRemove:`, e.message)
  }
})

client.on('guildMemberUpdate', async (oldMember, newMember) => {
  try {
    const perdeuRole1 = ROLE_1_ID && oldMember.roles.cache.has(ROLE_1_ID) && !newMember.roles.cache.has(ROLE_1_ID)
    const perdeuRole2 = ROLE_2_ID && oldMember.roles.cache.has(ROLE_2_ID) && !newMember.roles.cache.has(ROLE_2_ID)
    const ganhouRole1 = ROLE_1_ID && !oldMember.roles.cache.has(ROLE_1_ID) && newMember.roles.cache.has(ROLE_1_ID)
    const ganhouRole2 = ROLE_2_ID && !oldMember.roles.cache.has(ROLE_2_ID) && newMember.roles.cache.has(ROLE_2_ID)

    if (perdeuRole1 || perdeuRole2) {
      const filePath = perdeuRole1 ? MODS_USERS_FILE : PAINEL_USERS_FILE
      const data = loadUsers(filePath)
      const userIdx = data.users.findIndex(u => u.discord_id === newMember.id)
      if (userIdx !== -1) {
        data.users[userIdx].active = false
        data.users[userIdx].bloqueado_motivo = 'Cargo removido'
        saveUsers(filePath, data)
        console.log(`[Bot] Usuário ${data.users[userIdx].username} desativado (cargo removido)`)
      }
    }

    if (ganhouRole1 || ganhouRole2) {
      const filePath = ganhouRole1 ? MODS_USERS_FILE : PAINEL_USERS_FILE
      const data = loadUsers(filePath)
      const userIdx = data.users.findIndex(u => u.discord_id === newMember.id)
      if (userIdx !== -1) {
        data.users[userIdx].active = true
        data.users[userIdx].bloqueado_motivo = null
        saveUsers(filePath, data)
        console.log(`[Bot] Usuário ${data.users[userIdx].username} reativado (cargo adicionado)`)
      }
    }

    // Sincronizar avatar se mudou
    if (oldMember.avatar !== newMember.avatar || oldMember.user.avatar !== newMember.user.avatar) {
      syncUserAvatar(newMember.id).catch(() => {})
    }
  } catch (e) {
    console.warn(`[Bot] Erro ao processar guildMemberUpdate:`, e.message)
  }
})

client.on('interactionCreate', async (interaction) => {
  if (!interaction.isChatInputCommand()) return
  if (!ADMIN_IDS.includes(interaction.user.id)) return interaction.reply({ content: `${EMOJIS.ERROR} Sem permissão.`, flags: MessageFlags.Ephemeral })

  const { commandName, options } = interaction

  if (commandName === 'embed') {
    const contexto = options.getString('contexto')
    const isLauncher = contexto === 'launcher'
    
    const embed = new EmbedBuilder()
      .setColor(0x5865F2)
      .setTitle(`${EMOJIS.DISCORD} Featx — ${isLauncher ? 'Launcher Mods' : 'Painel Farm'}`)
      .setDescription([
          `Olá! Para acessar o **${isLauncher ? 'Featx Launcher' : 'Featx Painel'}**, você precisa gerar suas credenciais.`,
          '',
          `${EMOJIS.INFO} **Como funciona?**`,
          `1. Clique no botão **Autorizar** abaixo.`,
          `2. Suas credenciais serão enviadas por **DM**.`,
          `3. Se sua DM estiver fechada, enviaremos aqui temporariamente.`,
          '',
      ].join('\n'))
      .setThumbnail(client.user.displayAvatarURL())
      .setTimestamp()
      .setFooter({ text: 'Featx Sistema', iconURL: client.user.displayAvatarURL() })

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setLabel('Autorizar com Discord')
        .setEmoji(EMOJIS.DISCORD)
        .setStyle(ButtonStyle.Link)
        .setURL(buildOAuthUrl(contexto, interaction.channelId))
    )

    await interaction.channel.send({ embeds: [embed], components: [row] })
    return interaction.reply({ content: `${EMOJIS.SUCCESS} Embed enviado com sucesso!`, flags: MessageFlags.Ephemeral })
  }

  if (commandName === 'listar') {
    const sistema = options.getString('sistema')
    const file = sistema === 'launcher' ? MODS_USERS_FILE : PAINEL_USERS_FILE
    const data = loadUsers(file)
    
    const lista = data.users.map((u, i) => `${i+1}. ${u.active ? EMOJIS.SUCCESS : EMOJIS.ERROR} **${u.username}** (${u.plan || 'free'})`).join('\n') || 'Nenhum usuário registrado.'
    
    const embed = new EmbedBuilder()
        .setTitle(`${EMOJIS.SETTINGS} Usuários — ${sistema === 'launcher' ? 'Launcher' : 'Painel'}`)
        .setDescription(lista)
        .setColor(0x5865F2)
        .setTimestamp()
        
    return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral })
  }
  
  if (commandName === 'remover') {
    const sistema = options.getString('sistema')
    const usuario = options.getString('usuario')
    const file = sistema === 'launcher' ? MODS_USERS_FILE : PAINEL_USERS_FILE
    const data = loadUsers(file)
    const idx = data.users.findIndex(u => u.username.toLowerCase() === usuario.toLowerCase())
    
    if (idx === -1) return interaction.reply({ content: `${EMOJIS.ERROR} Usuário **${usuario}** não encontrado no sistema **${sistema}**.`, flags: MessageFlags.Ephemeral })
    
    const userData = data.users[idx]
    const discordId = userData.discord_id

    // Remover cargos se vinculado a Discord
    if (discordId) {
      const isLauncher = sistema === 'launcher'
      const r1 = await gerenciarCargo(GUILD_1_ID, ROLE_1_ID, discordId, 'remove')
      const r2 = GUILD_2_ID ? await gerenciarCargo(GUILD_2_ID, ROLE_2_ID, discordId, 'remove') : null
      
      const resultados = [
        r1.ok ? `${EMOJIS.SUCCESS} ${r1.msg}` : `⚠️ ${r1.msg}`,
        ...(r2 ? [r2.ok ? `${EMOJIS.SUCCESS} ${r2.msg}` : `⚠️ ${r2.msg}`] : [])
      ]
      
      sendLog('erro', 'Usuário Removido', [
        { name: `${EMOJIS.USER} Usuário`, value: usuario, inline: true },
        { name: `${EMOJIS.SETTINGS} Cargos`, value: resultados.join('\n'), inline: false },
      ])
    }
    
    data.users.splice(idx, 1)
    saveUsers(file, data)
    
    return interaction.reply({ content: `${EMOJIS.SUCCESS} Usuário **${usuario}** removido com sucesso do sistema **${sistema}**!`, flags: MessageFlags.Ephemeral })
  }

  if (commandName === 'registrar') {
    const sistema = options.getString('sistema')
    const usuario = options.getString('usuario')
    const plano = options.getString('plano') || 'free'
    const discordUser = options.getUser('discord')
    const file = sistema === 'launcher' ? MODS_USERS_FILE : PAINEL_USERS_FILE
    const data = loadUsers(file)

    if (data.users.some(u => u.username.toLowerCase() === usuario.toLowerCase())) {
      return interaction.reply({ content: `${EMOJIS.ERROR} Usuário **${usuario}** já existe no sistema **${sistema}**.`, flags: MessageFlags.Ephemeral })
    }

    const pin = String(Math.floor(100000 + Math.random() * 900000))
    const novoUsuario = {
      username: usuario,
      pin,
      discord_id: discordUser?.id || null,
      plan: plano,
      active: true,
      hwid: null,
      criado_em: new Date().toISOString()
    }

    data.users.push(novoUsuario)
    saveUsers(file, data)

    // Adicionar cargos se Discord foi fornecido
    let resultadosCargos = []
    if (discordUser) {
      const isLauncher = sistema === 'launcher'
      const r1 = await gerenciarCargo(GUILD_1_ID, ROLE_1_ID, discordUser.id, 'add')
      const r2 = GUILD_2_ID ? await gerenciarCargo(GUILD_2_ID, ROLE_2_ID, discordUser.id, 'add') : null
      
      resultadosCargos = [
        r1.ok ? `${EMOJIS.SUCCESS} ${r1.msg}` : `⚠️ ${r1.msg}`,
        ...(r2 ? [r2.ok ? `${EMOJIS.SUCCESS} ${r2.msg}` : `⚠️ ${r2.msg}`] : [])
      ]

      syncUserAvatar(discordUser.id).catch(() => {})
    }

    const campos = [
      { name: `${EMOJIS.USER} Usuário`, value: usuario, inline: true },
      { name: `${EMOJIS.PLAN} Plano`, value: plano, inline: true },
      { name: `${EMOJIS.LOCK} PIN`, value: `\`${pin}\``, inline: false },
    ]

    if (resultadosCargos.length > 0) {
      campos.push({ name: `${EMOJIS.SETTINGS} Cargos`, value: resultadosCargos.join('\n'), inline: false })
    }

    sendLog('ok', `Usuário Registrado (${sistema === 'launcher' ? 'Launcher' : 'Painel'})`, campos)

    return interaction.reply({ content: `${EMOJIS.SUCCESS} Usuário **${usuario}** registrado com sucesso!\n\n**PIN:** \`${pin}\`\n**Plano:** ${plano}`, flags: MessageFlags.Ephemeral })
  }

  if (commandName === 'resethwid') {
    const sistema = options.getString('sistema')
    const usuario = options.getString('usuario')
    const file = sistema === 'launcher' ? MODS_USERS_FILE : PAINEL_USERS_FILE
    const data = loadUsers(file)
    const idx = data.users.findIndex(u => u.username.toLowerCase() === usuario.toLowerCase())

    if (idx === -1) return interaction.reply({ content: `${EMOJIS.ERROR} Usuário **${usuario}** não encontrado no sistema **${sistema}**.`, flags: MessageFlags.Ephemeral })

    const hwid_antigo = data.users[idx].hwid || 'Não vinculado'
    data.users[idx].hwid = null
    saveUsers(file, data)

    sendLog('aviso', `HWID Resetado (${sistema === 'launcher' ? 'Launcher' : 'Painel'})`, [
      { name: `${EMOJIS.USER} Usuário`, value: usuario, inline: true },
      { name: `🖥️ HWID Anterior`, value: `\`${hwid_antigo.substring(0, 16)}…\``, inline: false },
    ])

    return interaction.reply({ content: `${EMOJIS.SUCCESS} HWID do usuário **${usuario}** foi resetado com sucesso!`, flags: MessageFlags.Ephemeral })
  }

  if (commandName === 'info') {
    const sistema = options.getString('sistema')
    const usuario = options.getString('usuario')
    const file = sistema === 'launcher' ? MODS_USERS_FILE : PAINEL_USERS_FILE
    const data = loadUsers(file)
    const user = data.users.find(u => u.username.toLowerCase() === usuario.toLowerCase())

    if (!user) return interaction.reply({ content: `${EMOJIS.ERROR} Usuário **${usuario}** não encontrado no sistema **${sistema}**.`, flags: MessageFlags.Ephemeral })

    const embed = new EmbedBuilder()
      .setTitle(`${EMOJIS.USER} Informações de ${user.username}`)
      .setColor(user.active ? 0x57F287 : 0xED4245)
      .addFields(
        { name: `${EMOJIS.PLAN} Plano`, value: user.plan || 'free', inline: true },
        { name: `${user.active ? EMOJIS.SUCCESS : EMOJIS.ERROR} Status`, value: user.active ? 'Ativo' : 'Inativo', inline: true },
        { name: `${EMOJIS.LOCK} PIN`, value: `\`${user.pin}\``, inline: true },
        { name: `🖥️ HWID`, value: user.hwid ? `\`${user.hwid.substring(0, 24)}…\`` : 'Não vinculado', inline: false },
        { name: `🆔 Discord ID`, value: user.discord_id || 'Não vinculado', inline: true },
        { name: `📅 Criado em`, value: new Date(user.criado_em).toLocaleString('pt-BR'), inline: false },
      )
      .setTimestamp()

    if (!user.active && user.bloqueado_motivo) {
      embed.addFields({ name: '⛔ Motivo', value: user.bloqueado_motivo, inline: false })
    }

    return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral })
  }
})

module.exports = { client, checkUserAccess, sendLog, syncUserAvatar, gerenciarCargo, syncAccessAll }
client.login(BOT_TOKEN)
