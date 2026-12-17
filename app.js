(() => {
  // ---------- Elements ----------
  const chatArea = document.getElementById('chatArea');
  const emptyState = document.getElementById('emptyState');
  const messagesEl = document.getElementById('messages');
  const input = document.getElementById('promptInput');
  const sendBtn = document.getElementById('sendBtn');
  const newChatBtn = document.getElementById('newChatBtn');
  const heroLogo = document.getElementById('heroLogo');
  const sidebar = document.getElementById('sidebar');
  const mobileMenuBtn = document.getElementById('mobileMenuBtn');
  const chatHistoryEl = document.getElementById('chatHistory');
  const attachBtn = document.getElementById('attachBtn');
  const fileInput = document.getElementById('fileInput');
  const attachmentPreview = document.getElementById('attachmentPreview');
  const composer = document.getElementById('composer');
  const statusDot = document.getElementById('statusDot');
  const statusText = document.getElementById('statusText');
  const modelSelect = document.getElementById('modelSelect');
  const userNameLabel = document.getElementById('userNameLabel');
  const userAvatar = document.getElementById('userAvatar');
  const brandLogoWrap = document.getElementById('brandLogoWrap');
  const settingsModal = document.getElementById('settingsModal');

  // Netlify Function endpoint (same site). The secret API key stays on Netlify, never here.
  const PEX_API_URL = '/.netlify/functions/pex-chat';

  // ---------- State ----------
  const STORAGE_KEY = 'pex_ai_v3';
  let state = loadState();
  let isGenerating = false;
  let abortTyping = null;
  let pendingAttachments = [];

  function uid() { return 'c_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8); }
  function nowISO() { return new Date().toISOString(); }

  function defaultState() {
    const chat = { id: uid(), title: 'New conversation', createdAt: nowISO(), updatedAt: nowISO(), messages: [] };
    return {
      activeChatId: chat.id,
      chats: [chat],
      settings: {
        userName: 'You',
        personality: 'balanced',
        enterToSend: true,
        showTimestamps: false,
        model: 'pex-1'
      }
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.chats) && parsed.chats.length) {
          const def = defaultState();
          parsed.settings = { ...def.settings, ...(parsed.settings || {}) };
          if (!parsed.activeChatId || !parsed.chats.find(c => c.id === parsed.activeChatId)) parsed.activeChatId = parsed.chats[0].id;
          return parsed;
        }
      }
      // migrate older versions
      for (const k of ['pex_ai_v2', 'pex_ai_v1']) {
        const old = localStorage.getItem(k);
        if (!old) continue;
        const parsed = JSON.parse(old);
        if (parsed && Array.isArray(parsed.chats) && parsed.chats.length) {
          const def = defaultState();
          parsed.settings = { ...def.settings, ...(parsed.settings || {}), model: 'pex-1' };
          delete parsed.connections;
          if (!parsed.activeChatId || !parsed.chats.find(c => c.id === parsed.activeChatId)) parsed.activeChatId = parsed.chats[0].id;
          return parsed;
        }
      }
      return defaultState();
    } catch {
      return defaultState();
    }
  }

  function saveState() { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch {} }
  function activeChat() { return state.chats.find(c => c.id === state.activeChatId) || state.chats[0]; }

  function setStatus(text, mode = 'ready') {
    if (statusText) statusText.textContent = text;
    if (statusDot) statusDot.className = 'badge-dot' + (mode === 'busy' ? ' busy' : mode === 'error' ? ' error' : '');
  }

  function toast(msg) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove('show'), 2400);
  }

  // ---------- Hosted PEX API (Netlify Function) ----------
  function buildApiHistory(skipId) {
    const chat = activeChat();
    return chat.messages
      .filter(m => m.content && m.id !== skipId)
      .slice(-12)
      .map(m => ({
        role: m.role === 'user' ? 'user' : 'assistant',
        content: String(m.content).slice(0, 8000)
      }));
  }

  async function askPexApi(message, history = [], attachments = []) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60000);

    try {
      const names = (attachments || []).map(a => a && a.name).filter(Boolean);
      const finalMessage = names.length
        ? `${message || ''}\n\nAttached files: ${names.join(', ')}`
        : message;

      const res = await fetch(PEX_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: finalMessage,
          history: history || [],
          attachments: names
        }),
        signal: controller.signal
      });

      const raw = await res.text();
      let data;
      try { data = JSON.parse(raw); }
      catch { throw new Error(raw.slice(0, 200) || 'Bad API response'); }

      if (!res.ok || !data.reply) {
        throw new Error(data.error || ('HTTP ' + res.status));
      }
      return data.reply;
    } finally {
      clearTimeout(timer);
    }
  }

  async function getPexReply(message, opts = {}) {
    try {
      return await askPexApi(message, opts.history || [], opts.attachments || []);
    } catch (err) {
      console.warn('PEX API unavailable; using local demo brain.', err);
      return getResponse(message, { attachments: opts.attachments || [] });
    }
  }

  function escapeHtml(str) {
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function fmtTime(iso) { try { return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); } catch { return ''; } }
  function autoResize() { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 200) + 'px'; }
  function scrollToBottom(smooth = true) { requestAnimationFrame(() => { chatArea.scrollTo({ top: chatArea.scrollHeight, behavior: smooth ? 'smooth' : 'auto' }); }); }

  function setGenerating(on) {
    isGenerating = on;
    if (heroLogo) heroLogo.classList.toggle('generating', on);
    if (brandLogoWrap) brandLogoWrap.classList.toggle('generating', on);
    document.querySelectorAll('.pex-avatar-wrap').forEach(el => el.classList.toggle('generating', on));
    if (on) {
      sendBtn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>';
      sendBtn.classList.add('stop'); sendBtn.title = 'Stop'; setStatus('Generating...', 'busy');
    } else {
      sendBtn.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 2 11 13M22 2l-7 20-4-9-9-4 20-7z"/></svg>';
      sendBtn.classList.remove('stop'); sendBtn.title = 'Send'; setStatus('Ready', 'ready');
    }
  }

  // ---------- Markdown-ish rendering ----------
  function renderMarkdown(text) {
    const codeBlocks = [];
    let s = String(text ?? '');
    s = s.replace(/```(\w*)\n?([\s\S]*?)```/g, (_, lang, code) => {
      const idx = codeBlocks.push({ lang: (lang || 'code').toLowerCase(), code: code.replace(/\n$/, '') }) - 1;
      return `\n%%CODEBLOCK_${idx}%%\n`;
    });
    s = escapeHtml(s);
    s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');

    const lines = s.split(/\r?\n/);
    let out = ''; let inUl = false, inOl = false;
    const flushLists = () => { if (inUl) { out += '</ul>'; inUl = false; } if (inOl) { out += '</ol>'; inOl = false; } };
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const codeMatch = line.match(/^%%CODEBLOCK_(\d+)%%$/);
      if (codeMatch) {
        flushLists();
        const b = codeBlocks[Number(codeMatch[1])];
        out += `<div class="code-block-wrap"><div class="code-bar"><span class="code-lang">${escapeHtml(b.lang)}</span><button class="code-copy-btn" data-copy-code="${codeMatch[1]}">Copy</button></div><pre><code>${escapeHtml(b.code)}</code></pre></div>`;
        continue;
      }
      const ul = line.match(/^\s*[•\-]\s+(.*)/);
      const ol = line.match(/^\s*\d+\.\s+(.*)/);
      if (ul) { if (inOl) { out += '</ol>'; inOl = false; } if (!inUl) { out += '<ul>'; inUl = true; } out += `<li>${ul[1]}</li>`; }
      else if (ol) { if (inUl) { out += '</ul>'; inUl = false; } if (!inOl) { out += '<ol>'; inOl = true; } out += `<li>${ol[1]}</li>`; }
      else if (line.trim() === '') { flushLists(); }
      else {
        flushLists();
        let para = line;
        while (i + 1 < lines.length && lines[i+1].trim() !== '' && !lines[i+1].match(/^\s*[•\-]\s+/) && !lines[i+1].match(/^\s*\d+\.\s+/) && !lines[i+1].match(/^%%CODEBLOCK_/)) { i++; para += '<br>' + lines[i]; }
        out += `<p>${para}</p>`;
      }
    }
    flushLists();
    return out || '<p></p>';
  }

  function attachCodeCopyHandlers(container) {
    container.querySelectorAll('[data-copy-code]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const wrap = btn.closest('.code-block-wrap');
        const code = wrap ? wrap.querySelector('code').textContent : '';
        try { await navigator.clipboard.writeText(code); btn.textContent = 'Copied!'; setTimeout(() => btn.textContent = 'Copy', 1200); }
        catch { const ta = document.createElement('textarea'); ta.value = code; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); btn.textContent = 'Copied!'; setTimeout(() => btn.textContent = 'Copy', 1200); } catch {} ta.remove(); }
      });
    });
  }

  // ---------- Chat list / rendering ----------
  function renderChatList() {
    chatHistoryEl.innerHTML = '';
    const sorted = [...state.chats].sort((a,b) => (b.updatedAt||'').localeCompare(a.updatedAt||''));
    for (const chat of sorted) {
      const item = document.createElement('button');
      item.className = 'history-item' + (chat.id === state.activeChatId ? ' active' : '');
      item.innerHTML = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" style="flex-shrink:0"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg><span class="chat-title">${escapeHtml(chat.title || 'New conversation')}</span><span class="chat-actions"><span class="mini-icon-btn danger" data-del-chat="${chat.id}" title="Delete"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M8 6V4h8v2M7 6l1 13h8l1-13"/></svg></span></span>`;
      item.addEventListener('click', (e) => { const del = e.target.closest('[data-del-chat]'); if (del) { e.stopPropagation(); deleteChat(del.getAttribute('data-del-chat')); return; } switchChat(chat.id); });
      chatHistoryEl.appendChild(item);
    }
  }

  function switchChat(id) { if (isGenerating) { if (abortTyping && abortTyping.stop) abortTyping.stop(); setGenerating(false); } state.activeChatId = id; saveState(); renderChatList(); renderActiveChat(); closeSidebarMobile(); }
  function createNewChat() { if (isGenerating) { if (abortTyping && abortTyping.stop) abortTyping.stop(); setGenerating(false); } const chat = { id: uid(), title: 'New conversation', createdAt: nowISO(), updatedAt: nowISO(), messages: [] }; state.chats.unshift(chat); state.activeChatId = chat.id; saveState(); renderChatList(); renderActiveChat(); closeSidebarMobile(); input.focus(); }
  function deleteChat(id) { const idx = state.chats.findIndex(c => c.id === id); if (idx === -1) return; state.chats.splice(idx, 1); if (!state.chats.length) state.chats.push({ id: uid(), title: 'New conversation', createdAt: nowISO(), updatedAt: nowISO(), messages: [] }); if (state.activeChatId === id) state.activeChatId = state.chats[0].id; saveState(); renderChatList(); renderActiveChat(); }
  function clearAllChats() { if (!confirm('Clear all chats? This cannot be undone.')) return; const def = defaultState(); state.chats = def.chats; state.activeChatId = def.activeChatId; saveState(); renderChatList(); renderActiveChat(); toast('All chats cleared.'); }

  function makePexAvatar() { const avatar = document.createElement('div'); avatar.className = 'avatar pex'; avatar.innerHTML = `<div class="pex-avatar-wrap ${isGenerating ? 'generating' : ''}"><img src="logo.webp" alt="PEX" class="pex-avatar-img" /><span class="logo-breath-dot"></span></div>`; return avatar; }

  function buildMessageEl(msg, { streaming = false } = {}) {
    const wrap = document.createElement('div');
    wrap.className = `message ${msg.role}`;
    wrap.dataset.msgId = msg.id || '';
    if (msg.role === 'user') {
      const time = state.settings.showTimestamps ? `<div class="msg-time">${escapeHtml(fmtTime(msg.createdAt))}</div>` : '';
      let attachmentsHtml = '';
      if (msg.attachments && msg.attachments.length) {
        attachmentsHtml = '<div class="msg-attachments">' + msg.attachments.map(a => {
          if (a.dataUrl && (a.type||'').startsWith('image/')) return `<img class="msg-attachment-img" src="${a.dataUrl}" alt="${escapeHtml(a.name||'image')}" />`;
          return `<div class="msg-attachment">📎 ${escapeHtml(a.name||'file')}</div>`;
        }).join('') + '</div>';
      }
      wrap.innerHTML = `<div class="bubble-wrap">${time ? `<div class="msg-head" style="justify-content:flex-end">${time}</div>` : ''}<div class="bubble">${escapeHtml(msg.content || '')}</div>${attachmentsHtml}</div>`;
    } else {
      const time = state.settings.showTimestamps ? `<span class="msg-time">${escapeHtml(fmtTime(msg.createdAt))}</span>` : '';
      const avatar = makePexAvatar();
      const body = document.createElement('div');
      body.className = 'bubble-wrap';
      body.innerHTML = `<div class="msg-head"><span class="msg-name">PEX</span>${time}</div><div class="bubble">${streaming ? '<div class="typing"><span></span><span></span><span></span></div>' : renderMarkdown(msg.content || '')}</div><div class="msg-actions"><button class="msg-action-btn" data-action="copy-msg">Copy</button><button class="msg-action-btn" data-action="regen-msg">Regenerate</button></div>`;
      wrap.appendChild(avatar); wrap.appendChild(body);
      attachCodeCopyHandlers(body);
      body.querySelectorAll('[data-action="copy-msg"]').forEach(btn => btn.addEventListener('click', () => copyText(msg.content || '', btn)));
      body.querySelectorAll('[data-action="regen-msg"]').forEach(btn => btn.addEventListener('click', () => regenerateLast()));
    }
    return wrap;
  }

  async function copyText(text, btn) { try { await navigator.clipboard.writeText(text); if (btn) { btn.textContent = 'Copied!'; setTimeout(()=>btn.textContent='Copy', 1200); } toast('Copied.'); } catch { toast('Could not copy.'); } }
  function renderActiveChat() { const chat = activeChat(); messagesEl.innerHTML = ''; if (!chat || chat.messages.length === 0) { emptyState.style.display = ''; } else { emptyState.style.display = 'none'; for (const msg of chat.messages) messagesEl.appendChild(buildMessageEl(msg)); } scrollToBottom(false); }
  function addMessageToState(role, content, attachments = []) { const chat = activeChat(); const msg = { id: uid(), role, content, attachments, createdAt: nowISO() }; chat.messages.push(msg); chat.updatedAt = nowISO(); if (role === 'user' && chat.title === 'New conversation') chat.title = content.slice(0, 36) + (content.length > 36 ? '...' : ''); saveState(); renderChatList(); return msg; }
  // ---------- Attachments ----------
  function renderAttachments() {
    attachmentPreview.innerHTML = '';
    pendingAttachments.forEach((a, i) => {
      const chip = document.createElement('div'); chip.className = 'attachment-chip';
      const thumb = (a.type && a.type.startsWith('image/') && a.dataUrl) ? `<img class="attachment-thumb" src="${a.dataUrl}" alt="" />` : '<span>📎</span>';
      chip.innerHTML = `${thumb}<span class="name">${escapeHtml(a.name)}</span><button class="remove-att" data-remove-att="${i}" title="Remove">✕</button>`;
      chip.querySelector('[data-remove-att]').addEventListener('click', () => { pendingAttachments.splice(i, 1); renderAttachments(); });
      attachmentPreview.appendChild(chip);
    });
  }
  async function handleFiles(files) {
    const list = Array.from(files || []).slice(0, 6);
    for (const file of list) {
      if (file.size > 4 * 1024 * 1024) { toast(`${file.name} is too big (max 4MB for this local demo).`); continue; }
      const att = { name: file.name, type: file.type || 'application/octet-stream', size: file.size, dataUrl: null, textContent: null };
      const isImage = (file.type || '').startsWith('image/');
      const isText = (file.type || '').startsWith('text/') || /\.(txt|md|json|js|ts|lua|py|html|css|csv|xml|yml|yaml)$/i.test(file.name);
      if (isImage || isText) { att.dataUrl = await readFileAsDataURL(file); if (isText) { try { att.textContent = await file.text(); } catch {} } }
      pendingAttachments.push(att);
    }
    renderAttachments();
  }
  function readFileAsDataURL(file) { return new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = () => resolve(null); r.readAsDataURL(file); }); }

  // ---------- Model label ----------
  function getSelectedModelLabel() { return 'PEX 1.0'; }
  // ---------- PEX Brain (local demo responses) ----------
  function detectIntent(text) {
    const t = (text || '').toLowerCase().trim();
    return {
      t,
      isGreeting: /^(hi|hello|hey|yo|sup|wsp|what'?s up|hola)\b/.test(t),
      isWho: /\b(who are you|what are you|your name|are you (chatgpt|claude|gpt|gemini|mimo))\b/.test(t),
      asksCapabilities: /\b(what can you do|help|capabilities|what do you do)\b/.test(t),
      mentionsRoblox: /\b(roblox|roblox studio|lua|luau|rblx)\b/.test(t),
      mentionsBlender: /\b(blender|bpy|3d model|modeling|mesh|low poly)\b/.test(t),
      mentionsWebsite: /\b(website|web ?site|landing page|html|css|frontend|ui|web app|portfolio)\b/.test(t),
      asksScript: /\b(script|code|coding|program|function|fix|debug|error|make|build|create|generate|write)\b/.test(t),
      asksGame: /\b(game|simulator|obby|tycoon|round system|leaderstats|datastore|npc|gui|combat|story game)\b/.test(t),
      asksPlan: /\b(plan|idea|ideas|concept|design|how should i|where do i start)\b/.test(t),
      asksConnect: /\b(connect|connected|connection|link|hook up|pair|integrate|plugin|api)\b/.test(t),
      isConfirm: /^(yes|yep|yeah|yea|yup|sure|ok|okay|k|bet|go ahead|do it|please do|alr|alright)\b/.test(t),
      isThanks: /\b(thanks|thank you|thx|appreciate it)\b/.test(t),
      isShort: t.length < 60
    };
  }

  function makeRobloxScript(prompt) {
    const lower = (prompt || '').toLowerCase();
    if (lower.includes('simulator') || lower.includes('pets') || lower.includes('shop')) {
      return `-- PEX | Roblox Simulator starter (ServerScriptService)
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

-- Remotes
local remotes = Instance.new("Folder")
remotes.Name = "Remotes"
remotes.Parent = ReplicatedStorage

local addCoinsEvent = Instance.new("RemoteEvent")
addCoinsEvent.Name = "AddCoins"
addCoinsEvent.Parent = remotes

local buyPetEvent = Instance.new("RemoteFunction")
buyPetEvent.Name = "BuyPet"
buyPetEvent.Parent = remotes

local PETS = {
\tDog = { price = 100, multiplier = 2 },
\tCat = { price = 250, multiplier = 3 },
\tDragon = { price = 1000, multiplier = 10 },
}

local function setupLeaderstats(player)
\tlocal leaderstats = Instance.new("Folder")
\tleaderstats.Name = "leaderstats"
\tleaderstats.Parent = player

\tlocal coins = Instance.new("IntValue")
\tcoins.Name = "Coins"
\tcoins.Value = 0
\tcoins.Parent = leaderstats

\tlocal gems = Instance.new("IntValue")
\tgems.Name = "Gems"
\tgems.Value = 0
\tgems.Parent = leaderstats

\tlocal equippedPet = Instance.new("StringValue")
\tequippedPet.Name = "EquippedPet"
\tequippedPet.Value = "None"
\tequippedPet.Parent = player
end

Players.PlayerAdded:Connect(setupLeaderstats)

addCoinsEvent.OnServerEvent:Connect(function(player)
\tlocal petName = player:FindFirstChild("EquippedPet") and player.EquippedPet.Value or "None"
\tlocal mult = (PETS[petName] and PETS[petName].multiplier) or 1
\tlocal coins = player:FindFirstChild("leaderstats") and player.leaderstats:FindFirstChild("Coins")
\tif coins then coins.Value += (1 * mult) end
end)

buyPetEvent.OnServerInvoke = function(player, petName)
\tlocal pet = PETS[petName]
\tif not pet then return false, "Pet not found" end
\tlocal coins = player.leaderstats and player.leaderstats:FindFirstChild("Coins")
\tif not coins or coins.Value < pet.price then return false, "Not enough coins" end
\tcoins.Value -= pet.price
\tplayer.EquippedPet.Value = petName
\treturn true, "Bought " .. petName
end

print("PEX: Simulator server ready")`;
    }
    if (lower.includes('obby') || lower.includes('checkpoint')) {
      return `-- PEX | Obby checkpoint system (ServerScriptService)
local Players = game:GetService("Players")

Players.PlayerAdded:Connect(function(player)
\tlocal leaderstats = Instance.new("Folder")
\tleaderstats.Name = "leaderstats"
\tleaderstats.Parent = player

\tlocal stage = Instance.new("IntValue")
\tstage.Name = "Stage"
\tstage.Value = 1
\tstage.Parent = leaderstats

\tplayer.CharacterAdded:Connect(function(char)
\t\tlocal hrp = char:WaitForChild("HumanoidRootPart")
\t\ttask.wait(0.1)
\t\tlocal checkpoint = workspace.Checkpoints:FindFirstChild(tostring(stage.Value))
\t\tif checkpoint then hrp.CFrame = checkpoint.CFrame + Vector3.new(0, 3, 0) end
\tend)
end)

for _, checkpoint in ipairs(workspace:WaitForChild("Checkpoints"):GetChildren()) do
\tif checkpoint:IsA("BasePart") then
\t\tcheckpoint.Touched:Connect(function(hit)
\t\t\tlocal player = Players:GetPlayerFromCharacter(hit.Parent)
\t\t\tif not player then return end
\t\t\tlocal stage = player.leaderstats and player.leaderstats:FindFirstChild("Stage")
\t\t\tlocal num = tonumber(checkpoint.Name)
\t\t\tif stage and num and num == stage.Value + 1 then
\t\t\t\tstage.Value = num
\t\t\tend
\t\tend)
\tend
end`;
    }
    if (lower.includes('combat') || lower.includes('sword') || lower.includes('punch')) {
      return `-- PEX | Simple combat hitbox (ServerScriptService)
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local remotes = ReplicatedStorage:FindFirstChild("Remotes") or Instance.new("Folder", ReplicatedStorage)
remotes.Name = "Remotes"
local attackEvent = remotes:FindFirstChild("Attack") or Instance.new("RemoteEvent", remotes)
attackEvent.Name = "Attack"

local DAMAGE = 10
local COOLDOWN = 0.6
local lastHit = {}

attackEvent.OnServerEvent:Connect(function(player)
\tlocal now = os.clock()
\tif lastHit[player] and now - lastHit[player] < COOLDOWN then return end
\tlastHit[player] = now

\tlocal char = player.Character
\tlocal hrp = char and char:FindFirstChild("HumanoidRootPart")
\tif not hrp then return end

\tfor _, other in ipairs(Players:GetPlayers()) do
\t\tif other ~= player and other.Character then
\t\t\tlocal ohrp = other.Character:FindFirstChild("HumanoidRootPart")
\t\t\tlocal hum = other.Character:FindFirstChildOfClass("Humanoid")
\t\t\tif ohrp and hum and (ohrp.Position - hrp.Position).Magnitude <= 8 then
\t\t\t\thum:TakeDamage(DAMAGE)
\t\t\tend
\t\tend
\tend
end)`;
    }
    return `-- PEX | Roblox Lua script template (ServerScriptService)
local Players = game:GetService("Players")

local function setupPlayer(player)
\tlocal leaderstats = Instance.new("Folder")
\tleaderstats.Name = "leaderstats"
\tleaderstats.Parent = player

\tlocal coins = Instance.new("IntValue")
\tcoins.Name = "Coins"
\tcoins.Value = 0
\tcoins.Parent = leaderstats

\tprint("PEX: loaded " .. player.Name)
end

Players.PlayerAdded:Connect(setupPlayer)
for _, p in ipairs(Players:GetPlayers()) do setupPlayer(p) end

-- Tell PEX what system you want next (GUI, combat, shop, saving, pets, rounds, etc.)`;
  }

  function makeBlenderScript(prompt) {
    const lower = (prompt || '').toLowerCase();
    if (lower.includes('house') || lower.includes('building')) {
      return `# PEX | Blender low-poly house generator
# Blender > Scripting tab > New > Paste > Run
import bpy

def mat(name, color):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    if bsdf: bsdf.inputs["Base Color"].default_value = color
    return m

bpy.ops.mesh.primitive_cube_add(size=2, location=(0, 0, 1))
base = bpy.context.active_object
base.name = "PEX_House_Base"
base.scale = (1.6, 1.2, 1)
bpy.ops.object.transform_apply(scale=True)
base.data.materials.append(mat("WallMat", (0.85, 0.8, 0.72, 1)))

bpy.ops.mesh.primitive_cone_add(vertices=4, radius1=2.3, depth=1.4, location=(0, 0, 2.7))
roof = bpy.context.active_object
roof.name = "PEX_Roof"
roof.rotation_euler[2] = 0.785398
roof.data.materials.append(mat("RoofMat", (0.55, 0.18, 0.14, 1)))

print("PEX: House created")`;
    }
    return `# PEX | Blender Python script
# Blender > Scripting tab > New > Paste > Run
import bpy

bpy.ops.mesh.primitive_uv_sphere_add(radius=1, location=(0, 0, 1))
obj = bpy.context.active_object
obj.name = "PEX_Model"

mat = bpy.data.materials.new(name="PEX_Material")
mat.use_nodes = True
bsdf = mat.node_tree.nodes.get("Principled BSDF")
if bsdf:
    bsdf.inputs["Base Color"].default_value = (0.25, 0.55, 1.0, 1)
    bsdf.inputs["Roughness"].default_value = 0.3
obj.data.materials.append(mat)

bpy.ops.object.shade_smooth()
print("PEX: Model created -", obj.name)`;
  }

  function makeWebsiteCode() {
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>My Project</title>
  <style>
    :root { --bg:#0b0d12; --card:#161a24; --text:#f4f7fb; --muted:#a5b0c2; --accent:#8fb0ff; }
    *{box-sizing:border-box} body{margin:0;font-family:Inter,Arial,sans-serif;background:linear-gradient(180deg,#0b0d12,#121725);color:var(--text)}
    .wrap{max-width:1100px;margin:0 auto;padding:24px}
    nav{display:flex;justify-content:space-between;align-items:center;padding:14px 0}
    .logo{font-weight:800;font-size:22px}.logo span{color:var(--accent)}
    .btn{background:#eef2f8;color:#111;padding:12px 18px;border-radius:12px;text-decoration:none;font-weight:700;display:inline-block}
    .hero{padding:70px 0 40px;display:grid;grid-template-columns:1.2fr 1fr;gap:28px;align-items:center}
    h1{font-size:clamp(36px,6vw,64px);line-height:1.05;margin:0 0 16px}
    p{color:var(--muted);line-height:1.7}
    .card{background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.08);border-radius:20px;padding:24px}
    .grid{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin-top:28px}
    .feature{background:var(--card);border:1px solid rgba(255,255,255,.07);border-radius:16px;padding:20px}
    @media(max-width:800px){.hero,.grid{grid-template-columns:1fr}}
  </style>
</head>
<body>
  <div class="wrap">
    <nav><div class="logo">My<span>Game</span></div><a class="btn" href="#">Play Now</a></nav>
    <section class="hero">
      <div>
        <h1>Build something players will remember.</h1>
        <p>A clean modern landing page starter made by PEX. Customize the text, colors, and sections for your project.</p>
        <a class="btn" href="#">Get Started</a>
      </div>
      <div class="card"><h3>Why it works</h3><p>Fast, clean, and easy to customize. Add screenshots, features, and a download/play button.</p></div>
    </section>
    <section class="grid">
      <div class="feature"><h3>Fast</h3><p>Simple structure and clean code.</p></div>
      <div class="feature"><h3>Modern</h3><p>Dark UI with smooth rounded styling.</p></div>
      <div class="feature"><h3>Easy</h3><p>Edit text and publish anywhere.</p></div>
    </section>
  </div>
</body>
</html>`;
  }

  function getLastUserMessage(chat) {
    for (let i = chat.messages.length - 2; i >= 0; i--) { // skip current assistant placeholder context
      if (chat.messages[i].role === 'user') return chat.messages[i].content || '';
    }
    return '';
  }

  function getResponse(userText, context) {
    const chat = activeChat();
    const intent = detectIntent(userText);
    const attachments = (context && context.attachments) || [];
    const hasImage = attachments.some(a => (a.type||'').startsWith('image/'));
    const name = state.settings.userName && state.settings.userName !== 'You' ? `, ${state.settings.userName}` : '';
    const lastUser = getLastUserMessage(chat);
    const last = detectIntent(lastUser);
    const combined = (lastUser + '\n' + userText).trim();
    const combinedIntent = detectIntent(combined);

    if (intent.isGreeting) {
      return `Hey${name}! I'm **PEX**. Tell me what you're building (Roblox script, game system, website, or 3D model) and I'll make it.`;
    }

    if (intent.isWho) {
      return "I'm **PEX** (PEX 1.0). I'm here to help you script, build games, make websites, and generate 3D model code. What do you need?";
    }

    if (intent.isThanks) {
      return "Got you. What do you want to build next?";
    }

    if (intent.asksCapabilities) {
      return "I can do this:\n\n- **Roblox/Lua**: game systems, GUI, combat, shops, simulator/obby/tycoon scripts\n- **Game creation**: full game plans + the scripts/systems to build them\n- **3D modeling (Blender Python)**: generate model scripts and scene setups\n- **Websites**: full HTML/CSS/JS pages\n\nTell me exactly what you want and I'll generate it.";
    }

    // Connection / "are you connected to roblox studio" style messages
    if (intent.asksConnect) {
      // If they ask about the API specifically, be honest about the fallback.
      if (/\b(api|backend|brain|real ai|model)\b/.test(intent.t) && !intent.mentionsRoblox && !intent.mentionsBlender) {
        return "The hosted API is not connected on this deploy yet, so PEX is currently using the built-in local demo brain.\n\nTo turn the API on: deploy the site from GitHub (not drag-and-drop), add `OPENAI_API_KEY` in Netlify Environment Variables, then redeploy.";
      }
      if (intent.mentionsRoblox) {
        return "No — this PEX website can’t directly connect to your Roblox Studio by itself.\n\nIf you want, I can still make the Roblox script right here. Tell me what you want the script to do (example: coins system, combat, NPC shop, GUI, obby checkpoints), and I’ll generate it.\n\nIf you meant a real connection for a public site, that needs a hosted PEX API + a Roblox plugin/server setup (not just this website).";
      }
      if (intent.mentionsBlender) {
        return "No — this PEX website can’t directly connect to Blender by itself.\n\nBut I can generate a Blender Python (bpy) script for what you want. Tell me what model/scene to make and I’ll write it.";
      }
      return "This PEX site doesn’t have a live tool connection by itself. But I can generate the code/script you need here. What are you trying to connect or build?";
    }

    // User says "yes/do it" after a question
    if (intent.isConfirm && lastUser) {
      if (last.mentionsRoblox || combinedIntent.mentionsRoblox) {
        const script = makeRobloxScript(combined);
        return "Alright — here's a Roblox Lua script:\n\n```lua\n" + script + "\n```\n\nIf you tell me the exact feature you want, I’ll customize this into the full system.";
      }
      if (last.mentionsBlender || combinedIntent.mentionsBlender) {
        const script = makeBlenderScript(combined);
        return "Alright — here's a Blender Python script:\n\n```python\n" + script + "\n```\n\nTell me the exact model/scene and I’ll tailor it.";
      }
      if (last.mentionsWebsite || combinedIntent.mentionsWebsite) {
        return "Alright — here's a website starter:\n\n```html\n" + makeWebsiteCode() + "\n```\n\nTell me the name, colors, and sections and I’ll customize it.";
      }
      return "Got it. Tell me exactly what to make (script, game system, website, or 3D model) and I’ll generate it.";
    }

    // Roblox requests
    if (intent.mentionsRoblox || (intent.asksGame && intent.asksScript)) {
      // if they just mention roblox but not what to make
      if (intent.mentionsRoblox && !/\b(simulator|obby|tycoon|combat|sword|punch|gui|shop|datastore|leaderstats|coin|pet|npc|round|checkpoint|inventory)\b/.test(intent.t) && intent.t.length < 80) {
        return "I can make a Roblox script for that. What do you want it to do?\n\nExamples:\n- coin/leaderstats system\n- simulator with pets + shop\n- obby checkpoints\n- combat system\n- GUI + RemoteEvents\n\nSend the exact feature and I’ll code it.";
      }
      const script = makeRobloxScript(userText + "\n" + lastUser);
      return "Here's a Roblox Lua script:\n\n```lua\n" + script + "\n```\n\n**Where to put it:** usually `ServerScriptService` (server script). If you want, tell me your exact game idea and I’ll turn this into a full system.";
    }

    // Blender / 3D
    if (intent.mentionsBlender) {
      const script = makeBlenderScript(userText + "\n" + lastUser);
      return "Here's a Blender Python (bpy) script:\n\n```python\n" + script + "\n```\n\n**How to run:** Blender → Scripting tab → New → Paste → Run.\n\nTell me the exact model (style, size, parts) and I’ll make it better.";
    }

    // Website
    if (intent.mentionsWebsite) {
      return "Here's a clean website starter:\n\n```html\n" + makeWebsiteCode() + "\n```\n\nTell me the name, colors, sections, and vibe and I’ll customize it for you.";
    }

    // Game plan / idea
    if (intent.asksGame && intent.asksPlan) {
      return "Game plan:\n\n**Core loop**\n1. Player does the main action\n2. Gets rewards\n3. Unlocks upgrades\n4. Repeats with harder goals\n\n**Build first (MVP)**\n- 1 map\n- 1 core mechanic\n- 1 currency\n- 1 shop/upgrades\n- simple UI\n\nTell me the game type (simulator, tycoon, obby, horror, FPS) and platform, and I’ll generate the full systems + scripts.";
    }

    // General coding
    if (intent.asksScript || /\b(javascript|python|typescript|html|css|java|c#|cpp|api|app|bug|error|fix)\b/.test(intent.t)) {
      return "I can code that. Send me:\n- language/platform\n- what it should do\n- any code/error you already have\n\nI’ll give you a clean working version.";
    }

    if (hasImage) {
      return "I can see the image you attached. If you tell me what you want from it (copy the UI, turn it into code, remake the design), I’ll build it. (This demo site doesn’t do real image vision yet.)";
    }

    if (attachments.length) {
      const names = attachments.map(a => a.name).join(', ');
      return `I got your file(s): **${names}**. Paste the part you want me to fix/build, or tell me what to make from it.`;
    }

    // Smart fallback (no generic "got it")
    return "Tell me what you want PEX to make and I’ll do it.\n\nPick one:\n- **Roblox script** (what system?)\n- **Game** (genre + idea)\n- **Website** (what kind?)\n- **Blender 3D script** (what model?)\n\nYou can just type it in plain words.";
  }
  // ---------- Send / generate ----------
  function typeText(el, text, done) {
    let i = 0;
    el.innerHTML = '';
    const cursor = document.createElement('span');
    cursor.className = 'cursor';
    el.appendChild(cursor);
    const speed = 12;
    let stopped = false;
    function tick() {
      if (stopped) return;
      let added = 0;
      while (i < text.length && added < 2) { cursor.before(document.createTextNode(text[i])); i++; added++; }
      scrollToBottom(false);
      if (i < text.length) { abortTyping = { stop: () => { stopped = true; cursor.remove(); done(true); } }; setTimeout(tick, speed); }
      else { cursor.remove(); abortTyping = null; done(false); }
    }
    tick();
    return () => { stopped = true; cursor.remove(); };
  }

  async function handleSend(forcedText) {
    const text = (forcedText != null ? String(forcedText) : input.value).trim();
    const attachments = pendingAttachments.slice();
    if (!text && attachments.length === 0) return;
    if (isGenerating) { if (abortTyping && abortTyping.stop) abortTyping.stop(); setGenerating(false); return; }

    emptyState.style.display = 'none';
    const userMsg = addMessageToState('user', text || (attachments.length ? `[Attached ${attachments.length} file(s)]` : ''), attachments.map(a => ({ name: a.name, type: a.type, dataUrl: (a.type||'').startsWith('image/') ? a.dataUrl : null })));
    messagesEl.appendChild(buildMessageEl(userMsg));

    input.value = ''; pendingAttachments = []; renderAttachments(); autoResize(); input.focus();

    const assistantMsg = addMessageToState('assistant', '', []);
    const shell = buildMessageEl(assistantMsg, { streaming: true });
    messagesEl.appendChild(shell);
    scrollToBottom();
    setGenerating(true);
    const bubble = shell.querySelector('.bubble');
    await new Promise(r => setTimeout(r, 450 + Math.random() * 450));

    if (!isGenerating) {
      const c = activeChat();
      if (c.messages.length && c.messages[c.messages.length-1].role === 'assistant' && !c.messages[c.messages.length-1].content) { c.messages.pop(); saveState(); }
      shell.remove(); setGenerating(false); return;
    }

    const reply = await getPexReply(text, {
      attachments,
      history: buildApiHistory(assistantMsg.id)
    });
    bubble.innerHTML = '';
    typeText(bubble, reply, (wasStopped) => {
      const partial = bubble.textContent || '';
      const finalText = wasStopped ? (partial || reply) : reply;
      const chatNow = activeChat();
      for (let i = chatNow.messages.length - 1; i >= 0; i--) { if (chatNow.messages[i].id === assistantMsg.id) { chatNow.messages[i].content = finalText; break; } }
      chatNow.updatedAt = nowISO(); saveState();
      bubble.innerHTML = renderMarkdown(finalText);
      attachCodeCopyHandlers(bubble.parentElement);
      shell.querySelectorAll('.pex-avatar-wrap').forEach(el => el.classList.remove('generating'));
      setGenerating(false); scrollToBottom(); renderChatList();
    });
  }

  function regenerateLast() {
    if (isGenerating) { toast('Wait for the current response to finish.'); return; }
    const chat = activeChat();
    let lastUser = null;
    for (let i = chat.messages.length - 1; i >= 0; i--) { if (chat.messages[i].role === 'user') { lastUser = chat.messages[i]; break; } }
    if (!lastUser) { toast('Nothing to regenerate yet.'); return; }
    while (chat.messages.length && chat.messages[chat.messages.length - 1].role === 'assistant') chat.messages.pop();
    saveState(); renderActiveChat();
    (async () => {
      emptyState.style.display = 'none';
      const assistantMsg = addMessageToState('assistant', '', []);
      const shell = buildMessageEl(assistantMsg, { streaming: true });
      messagesEl.appendChild(shell); scrollToBottom(); setGenerating(true);
      const bubble = shell.querySelector('.bubble');
      await new Promise(r => setTimeout(r, 400 + Math.random() * 400));
      if (!isGenerating) { const c = activeChat(); if (c.messages.length && c.messages[c.messages.length-1].role === 'assistant' && !c.messages[c.messages.length-1].content) { c.messages.pop(); saveState(); } shell.remove(); setGenerating(false); return; }
      const reply = await getPexReply(lastUser.content || '', {
        attachments: lastUser.attachments || [],
        history: buildApiHistory(assistantMsg.id)
      });
      bubble.innerHTML = '';
      typeText(bubble, reply, () => {
        const chatNow = activeChat();
        for (let i = chatNow.messages.length - 1; i >= 0; i--) { if (chatNow.messages[i].id === assistantMsg.id) { chatNow.messages[i].content = reply; break; } }
        chatNow.updatedAt = nowISO(); saveState();
        bubble.innerHTML = renderMarkdown(reply);
        attachCodeCopyHandlers(bubble.parentElement);
        shell.querySelectorAll('.pex-avatar-wrap').forEach(el => el.classList.remove('generating'));
        setGenerating(false); scrollToBottom(); renderChatList();
      });
    })();
  }

  // ---------- Settings ----------
  function openSettings() {
    document.getElementById('settingUserName').value = state.settings.userName || '';
    document.getElementById('settingPersonality').value = state.settings.personality || 'balanced';
    document.getElementById('settingEnterSend').checked = !!state.settings.enterToSend;
    document.getElementById('settingShowTimestamps').checked = !!state.settings.showTimestamps;
    settingsModal.classList.add('open');
  }
  function closeModal(el) { if (el) el.classList.remove('open'); }
  function saveSettings() {
    state.settings.userName = document.getElementById('settingUserName').value.trim() || 'You';
    state.settings.personality = document.getElementById('settingPersonality').value;
    state.settings.enterToSend = document.getElementById('settingEnterSend').checked;
    state.settings.showTimestamps = document.getElementById('settingShowTimestamps').checked;
    saveState(); applySettingsToUI(); renderActiveChat(); closeModal(settingsModal); toast('Settings saved.');
  }
  function applySettingsToUI() {
    const name = state.settings.userName || 'You';
    userNameLabel.textContent = name;
    userAvatar.textContent = (name.trim()[0] || 'Y').toUpperCase();
    if (modelSelect) modelSelect.value = state.settings.model || 'pex-1';
  }
  function exportChat() {
    const chat = activeChat();
    const lines = [`# ${chat.title || 'PEX Chat'}`, ''];
    for (const m of chat.messages) { lines.push(`## ${m.role === 'user' ? (state.settings.userName || 'You') : 'PEX'}`); lines.push(''); lines.push(m.content || ''); lines.push(''); }
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = (chat.title || 'pex-chat').replace(/[^a-z0-9-_ ]/gi, '').slice(0, 40).trim().replace(/\s+/g, '-') + '.md';
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); toast('Chat exported.');
  }
  function clearLocalData() {
    if (!confirm('Clear all PEX local data (chats and settings)?')) return;
    localStorage.removeItem(STORAGE_KEY); localStorage.removeItem('pex_ai_v2'); localStorage.removeItem('pex_ai_v1');
    state = defaultState(); applySettingsToUI(); renderChatList(); renderActiveChat(); closeModal(settingsModal); toast('Local data cleared.');
  }
  function closeSidebarMobile() { sidebar.classList.remove('open'); }

  // ---------- Events ----------
  sendBtn.addEventListener('click', () => handleSend());
  input.addEventListener('input', autoResize);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && state.settings.enterToSend) { e.preventDefault(); handleSend(); } });
  newChatBtn.addEventListener('click', createNewChat);
  document.getElementById('sidebarCloseBtn').addEventListener('click', closeSidebarMobile);
  document.getElementById('clearAllChatsBtn').addEventListener('click', clearAllChats);
  document.querySelectorAll('.suggestion').forEach(btn => { btn.addEventListener('click', () => { input.value = btn.getAttribute('data-prompt') || btn.textContent.trim(); autoResize(); handleSend(); }); });
  mobileMenuBtn.addEventListener('click', () => sidebar.classList.toggle('open'));
  document.addEventListener('click', (e) => { if (window.innerWidth <= 900 && sidebar.classList.contains('open')) { if (!sidebar.contains(e.target) && !mobileMenuBtn.contains(e.target)) sidebar.classList.remove('open'); } });
  attachBtn.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async (e) => { await handleFiles(e.target.files); fileInput.value = ''; });
  composer.addEventListener('dragover', (e) => { e.preventDefault(); composer.classList.add('dragover'); });
  composer.addEventListener('dragleave', () => composer.classList.remove('dragover'));
  composer.addEventListener('drop', async (e) => { e.preventDefault(); composer.classList.remove('dragover'); await handleFiles(e.dataTransfer.files); });
  input.addEventListener('paste', async (e) => { const items = e.clipboardData && e.clipboardData.items; if (!items) return; const files = []; for (const it of items) { if (it.kind === 'file') { const f = it.getAsFile(); if (f) files.push(f); } } if (files.length) await handleFiles(files); });
  document.getElementById('openSettingsBtn').addEventListener('click', () => { openSettings(); closeSidebarMobile(); });
  document.getElementById('topSettingsBtn').addEventListener('click', openSettings);
  document.getElementById('closeSettingsBtn').addEventListener('click', () => closeModal(settingsModal));
  settingsModal.addEventListener('click', (e) => { if (e.target === settingsModal) closeModal(settingsModal); });
  document.getElementById('saveSettingsBtn').addEventListener('click', saveSettings);
  document.getElementById('exportChatBtn').addEventListener('click', exportChat);
  document.getElementById('clearDataBtn').addEventListener('click', clearLocalData);
  modelSelect.addEventListener('change', () => { state.settings.model = modelSelect.value; saveState(); toast(`Model set to ${modelSelect.options[modelSelect.selectedIndex].text}.`); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeModal(settingsModal); closeSidebarMobile(); } });

  // ---------- Init ----------
  function init() { applySettingsToUI(); renderChatList(); renderActiveChat(); autoResize(); }
  init();
})();
