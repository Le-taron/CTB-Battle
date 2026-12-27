(function (global) {
  const FORMATION_ANGLE_DEG = 75;
  const hpAnimMap = new Map();
  let hpRafId = null;
  const expandedStatKeys = new Set();

  function getBattlefieldRect() {
    const bf = document.getElementById('battlefield');
    return bf.getBoundingClientRect();
  }

  // x축과 75도 각도를 이루는 좌우 대칭 포메이션 좌표 계산
  function getUnitPosition(faction, index, total) {
    const rect = getBattlefieldRect();
    const w = Math.max(rect.width, 640);
    const h = Math.max(rect.height, 360);

    const minTopPct = 22;
    const maxTopPct = 78;
    const t = total <= 1 ? 0.5 : index / (total - 1);
    const topPct = minTopPct + (maxTopPct - minTopPct) * t;

    const rad = (FORMATION_ANGLE_DEG * Math.PI) / 180;
    const tan75 = Math.tan(rad);
    const dyPx = ((topPct - 50) / 100) * h;
    const dxPx = dyPx / tan75;
    const dxPct = (dxPx / w) * 100;

    if (faction === 'player') {
      // 아군: 우상단 -> 좌하단 (x축과 75도)
      return { left: 32 - dxPct, top: topPct };
    }
    // 적군: 좌상단 -> 우하단 (아군과 좌우 대칭)
    return { left: 68 + dxPct, top: topPct };
  }

  function getUnitCenterInBattlefield(unitId) {
    const el = document.querySelector(`.unit-node[data-unit-id="${unitId}"]`);
    const bf = document.getElementById('battlefield');
    if (!el || !bf) return { x: 400, y: 240 };
    const uRect = el.getBoundingClientRect();
    const bRect = bf.getBoundingClientRect();
    return {
      x: uRect.left - bRect.left + uRect.width / 2,
      y: uRect.top - bRect.top + uRect.height / 2
    };
  }

  function ensureHpState(unit) {
    let entry = hpAnimMap.get(unit.id);
    const pct = (unit.hp / unit.maxHp) * 100;
    if (!entry) {
      entry = {
        fillPct: pct,
        trailPct: pct,
        healPct: pct,
        targetPct: pct,
        mode: 'idle',
        holdUntil: 0
      };
      hpAnimMap.set(unit.id, entry);
    }
    return entry;
  }

  function applyHpBarsToDom(unitId, entry) {
    const node = document.querySelector(`.unit-node[data-unit-id="${unitId}"]`);
    if (!node) return;
    const fill = node.querySelector('.hp-bar-fill');
    const trail = node.querySelector('.hp-bar-trail');
    const heal = node.querySelector('.hp-bar-heal');
    if (fill) fill.style.width = `${Math.max(0, Math.min(100, entry.fillPct))}%`;
    if (trail) trail.style.width = `${Math.max(0, Math.min(100, entry.trailPct))}%`;
    if (heal) heal.style.width = `${Math.max(0, Math.min(100, entry.healPct))}%`;
  }

  function stepHpAnimations(now) {
    let hasActive = false;
    const speedFactor = (global.BattleEngine.state.speedMult || 1) / 1.25;

    hpAnimMap.forEach((entry, unitId) => {
      if (entry.mode === 'damage') {
        if (now < entry.holdUntil) {
          hasActive = true;
        } else if (entry.trailPct > entry.targetPct + 0.15) {
          entry.trailPct = Math.max(entry.targetPct, entry.trailPct - 1.15 * speedFactor);
          hasActive = true;
        } else {
          entry.trailPct = entry.targetPct;
          entry.mode = 'idle';
        }
        applyHpBarsToDom(unitId, entry);
      } else if (entry.mode === 'heal') {
        if (now < entry.holdUntil) {
          hasActive = true;
        } else if (entry.fillPct < entry.healPct - 0.15) {
          entry.fillPct = Math.min(entry.healPct, entry.fillPct + 1.35 * speedFactor);
          entry.trailPct = entry.fillPct;
          hasActive = true;
        } else {
          entry.fillPct = entry.healPct;
          entry.trailPct = entry.healPct;
          entry.mode = 'idle';
        }
        applyHpBarsToDom(unitId, entry);
      }
    });

    if (hasActive) {
      hpRafId = requestAnimationFrame(stepHpAnimations);
    } else {
      hpRafId = null;
    }
  }

  function animateHpChange(unitId, prevHp, nextHp, maxHp, kind) {
    const prevPct = (prevHp / maxHp) * 100;
    const nextPct = (nextHp / maxHp) * 100;
    const entry = hpAnimMap.get(unitId) || {
      fillPct: prevPct,
      trailPct: prevPct,
      healPct: prevPct,
      targetPct: prevPct,
      mode: 'idle',
      holdUntil: 0
    };

    const now = performance.now();
    if (kind === 'damage') {
      entry.trailPct = Math.max(entry.trailPct, prevPct);
      entry.fillPct = nextPct;
      entry.healPct = nextPct;
      entry.targetPct = nextPct;
      entry.mode = 'damage';
      entry.holdUntil = now + global.BattleEngine.getDelay(220);
    } else if (kind === 'heal') {
      entry.fillPct = Math.min(entry.fillPct, prevPct);
      entry.trailPct = entry.fillPct;
      entry.healPct = nextPct;
      entry.targetPct = nextPct;
      entry.mode = 'heal';
      entry.holdUntil = now + global.BattleEngine.getDelay(160);
    }

    hpAnimMap.set(unitId, entry);
    applyHpBarsToDom(unitId, entry);
    if (!hpRafId) {
      hpRafId = requestAnimationFrame(stepHpAnimations);
    }
  }

  function resetHpAnimCache() {
    hpAnimMap.clear();
    if (hpRafId) {
      cancelAnimationFrame(hpRafId);
      hpRafId = null;
    }
  }

  function renderFactionLayer(containerId, units, faction) {
    const container = document.getElementById(containerId);
    const st = global.BattleEngine.state;
    const activeUnit = global.BattleEngine.getUnitById(st.activeUnitId);
    const selectedSkill =
      activeUnit && activeUnit.faction === 'player' && st.selectedSkillIndex !== null
        ? activeUnit.skills[st.selectedSkillIndex]
        : null;

    const validTargets = selectedSkill ? global.BattleEngine.getValidTargets(activeUnit, selectedSkill) : [];
    const validIds = new Set(validTargets.map((u) => u.id));
    const aoeMode = global.BattleEngine.isAoeSkill(selectedSkill);
    const isHealMode = Boolean(selectedSkill && (selectedSkill.targetType === 'ally' || selectedSkill.targetType === 'all_allies' || selectedSkill.targetType === 'self'));
    const nextActors = global.BattleEngine.getNextActors();

    container.innerHTML = units.map((u, idx) => {
      const pos = getUnitPosition(faction, idx, units.length);
      const hpEntry = ensureHpState(u);

      const isActive = st.activeUnitId === u.id;
      const isValidTarget = !st.isBusy && validIds.has(u.id);
      const isSelectedTarget = isValidTarget && (
        (aoeMode && st.selectedTargetId !== null) ||
        (!aoeMode && st.selectedTargetId === u.id)
      );

      let turnArrowHtml = '';
      if (u.alive && !isActive) {
        const isAllyNext = faction === 'player' && nextActors.allyNextId === u.id;
        const isEnemyNext = faction === 'enemy' && nextActors.enemyNextId === u.id;
        if (isAllyNext || isEnemyNext) {
          const isOverall = nextActors.overallNextId === u.id;
          const colorCls = faction === 'player' ? 'turn-arrow-ally' : 'turn-arrow-enemy';
          turnArrowHtml = `
            <div class="turn-arrow-wrap ${colorCls}">
              ${isOverall ? '<div class="turn-next-label">다음</div>' : ''}
              <div class="turn-arrow-icon">▼</div>
            </div>
          `;
        }
      }

      const selectArrowHtml = isSelectedTarget ? '<div class="target-select-arrow">▼</div>' : '';
      const stunBadge = u.alive && u.effects.stun > 0 ? `<div class="stun-badge" title="기절">💫</div>` : '';
      const pendingBadge = u.alive && u.pendingSkill ? `<div class="pending-badge">준비</div>` : '';

      const classes = [
        'unit-node',
        `faction-${faction}`,
        !u.alive ? 'is-dead' : '',
        isActive ? 'is-active' : '',
        u.effects.stun > 0 ? 'is-stunned' : '',
        isValidTarget ? 'is-targeting-valid' : '',
        isSelectedTarget ? 'is-target-selected' : '',
        isHealMode ? 'is-heal-target' : ''
      ].filter(Boolean).join(' ');

      return `
        <div class="${classes}" data-unit-id="${u.id}" style="left:${pos.left}%; top:${pos.top}%;">
          ${selectArrowHtml}
          ${turnArrowHtml}
          <div class="hp-bar-shell">
            <div class="hp-bar-trail" style="width:${hpEntry.trailPct}%;"></div>
            <div class="hp-bar-heal" style="width:${hpEntry.healPct}%;"></div>
            <div class="hp-bar-fill ${faction === 'player' ? 'player-hp' : 'enemy-hp'}" style="width:${hpEntry.fillPct}%;"></div>
          </div>
          <div class="unit-avatar-wrap">
            <span>${u.icon}</span>
            ${stunBadge}
            ${pendingBadge}
          </div>
          <div class="unit-shadow"></div>
        </div>
      `;
    }).join('');

    container.querySelectorAll('.unit-node').forEach((node) => {
      node.addEventListener('click', (e) => {
        e.stopPropagation();
        global.BattleEngine.handleTargetClick(node.dataset.unitId);
      });
    });
  }

  function renderUnits() {
    const st = global.BattleEngine.state;
    renderFactionLayer('players-layer', st.players, 'player');
    renderFactionLayer('enemies-layer', st.enemies, 'enemy');
  }

  function renderActionOverlay() {
    const layer = document.getElementById('action-overlay-layer');
    const st = global.BattleEngine.state;
    const active = global.BattleEngine.getUnitById(st.activeUnitId);

    if (!active || active.faction !== 'player' || st.isBusy || st.isDefeat || active.pendingSkill) {
      layer.innerHTML = '';
      return;
    }

    const idx = st.players.findIndex((p) => p.id === active.id);
    const pos = getUnitPosition('player', idx, st.players.length);
    const rect = getBattlefieldRect();
    const w = Math.max(rect.width, 640);
    const h = Math.max(rect.height, 360);

    const unitX = (pos.left / 100) * w;
    // 체력바와 그림자 높이를 보정한 아이콘 중심점
    const unitCenterY = (pos.top / 100) * h + 4;

    const btnWidth = Math.min(150, Math.max(122, w * 0.135));
    const stepY = 40;
    const rad = (FORMATION_ANGLE_DEG * Math.PI) / 180;
    const tan75 = Math.tan(rad);

    // 좌측 75도 정렬 (2번~3번 기술 사이가 unitCenterY와 일치)
    const baseRightX = Math.max(btnWidth + 14, unitX - 56);
    const buttonsHtml = active.skills.map((sk, sIdx) => {
      const offsetFromMid = (sIdx - (active.skills.length - 1) / 2) * stepY;
      const y = unitCenterY + offsetFromMid;
      // 아군 대열과 동일한 우상단 -> 좌하단 75도 기울기
      const slopeDx = -offsetFromMid / tan75;
      const leftX = Math.max(10, baseRightX - btnWidth + slopeDx);

      const isSelected = st.selectedSkillIndex === sIdx;
      const isFocused = st.selectedSkillIndex === null && st.focusedSkillIndex === sIdx;
      const cls = ['skill-name-btn', isSelected ? 'is-selected' : '', isFocused ? 'is-focused' : ''].filter(Boolean).join(' ');

      return `
        <button type="button" class="${cls}" data-skill-idx="${sIdx}" style="left:${leftX}px; top:${y}px; width:${btnWidth}px; transform: translate(0, -50%);">
          <span class="truncate">${sk.name}</span>
          <span class="text-[10px] opacity-75 ml-1">CT ${sk.cooldown}</span>
        </button>
      `;
    }).join('');

    // 우측 기술 설명 창 (재클릭 또는 E키)
    let descHtml = '';
    const descIdx = st.selectedSkillIndex !== null ? st.selectedSkillIndex : st.focusedSkillIndex;
    if (st.descOpen && active.skills[descIdx]) {
      const sk = active.skills[descIdx];
      const descLeft = Math.min(w - 256, unitX + 60);
      const descTop = Math.max(58, Math.min(h - 210, unitCenterY - 76));

      const tags = [];
      if (sk.power) tags.push(`위력 ${sk.power}`);
      tags.push(`쿨타임 ${sk.cooldown}`);
      if (sk.hits) tags.push(`${sk.hits}회 타격`);

      descHtml = `
        <div class="skill-desc-panel" style="left:${descLeft}px; top:${descTop}px;">
          <div class="flex items-start justify-between gap-2 mb-1.5">
            <div class="font-extrabold text-sm text-amber-300">${sk.name}</div>
            <button type="button" id="btn-close-desc" class="text-xs text-slate-400 hover:text-white cursor-pointer">✕</button>
          </div>
          <div class="flex flex-wrap gap-1 mb-2">
            ${tags.map((t) => `<span class="text-[11px] px-1.5 py-0.5 rounded bg-slate-800 border border-slate-600/70 text-sky-200">${t}</span>`).join('')}
          </div>
          <p class="text-xs text-slate-200 leading-relaxed mb-1.5">${sk.description}</p>
          <div class="text-[11px] text-slate-400">E 키 또는 기술 재클릭으로 닫기</div>
        </div>
      `;
    }

    layer.innerHTML = `<div class="skill-menu-anchor">${buttonsHtml}${descHtml}</div>`;

    layer.querySelectorAll('.skill-name-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        global.BattleEngine.selectSkill(Number(btn.dataset.skillIdx), false);
      });
    });

    const closeDescBtn = document.getElementById('btn-close-desc');
    if (closeDescBtn) {
      closeDescBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        global.BattleEngine.toggleSkillDesc();
      });
    }
  }

  function animateUnit(unitId, className) {
    const el = document.querySelector(`.unit-node[data-unit-id="${unitId}"]`);
    if (!el) return;
    el.classList.remove(className);
    void el.offsetWidth;
    el.classList.add(className);
    setTimeout(() => el.classList.remove(className), 600);
  }

  function spawnFloatingText(unitId, text, styleClass = 'dmg-normal') {
    const vfx = document.getElementById('vfx-layer');
    const center = getUnitCenterInBattlefield(unitId);
    const el = document.createElement('div');
    el.className = `floating-num ${styleClass}`;
    el.textContent = text;
    const jitterX = (Math.random() - 0.5) * 26;
    el.style.left = `${center.x + jitterX}px`;
    el.style.top = `${center.y - 18}px`;
    vfx.appendChild(el);
    setTimeout(() => el.remove(), 1800);
  }

  function spawnDamageParticles(unitId, isCrit = false) {
    const vfx = document.getElementById('vfx-layer');
    const center = getUnitCenterInBattlefield(unitId);
    const count = isCrit ? 18 : 11;

    for (let i = 0; i < count; i++) {
      const p = document.createElement('div');
      p.className = 'vfx-particle';
      const size = isCrit ? 5 + Math.random() * 5 : 4 + Math.random() * 4;
      const angle = Math.random() * Math.PI * 2;
      const dist = (isCrit ? 34 : 24) + Math.random() * 34;
      const dx = Math.cos(angle) * dist;
      const dy = Math.sin(angle) * dist;

      p.style.width = `${size}px`;
      p.style.height = `${size}px`;
      p.style.left = `${center.x}px`;
      p.style.top = `${center.y}px`;
      p.style.background = isCrit && i % 3 === 0 ? '#fde047' : (i % 2 === 0 ? '#ef4444' : '#dc2626');
      p.style.boxShadow = '0 0 8px rgba(239, 68, 68, 0.85)';
      vfx.appendChild(p);

      p.animate([
        { transform: 'translate(-50%, -50%) scale(1)', opacity: 1 },
        { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(0.25)`, opacity: 0 }
      ], { duration: 480 + Math.random() * 220, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'forwards' });

      setTimeout(() => p.remove(), 750);
    }
  }

  function spawnDotParticles(unitId) {
    const vfx = document.getElementById('vfx-layer');
    const center = getUnitCenterInBattlefield(unitId);
    const count = 6;

    for (let i = 0; i < count; i++) {
      const delay = i * 55;
      setTimeout(() => {
        const p = document.createElement('div');
        p.className = 'vfx-particle';
        const size = 3 + Math.random() * 3;
        const startX = center.x + (Math.random() - 0.5) * 30;
        const startY = center.y + (Math.random() - 0.5) * 20;
        const dx = (Math.random() - 0.5) * 24;
        const dy = -14 - Math.random() * 18;

        p.style.width = `${size}px`;
        p.style.height = `${size}px`;
        p.style.left = `${startX}px`;
        p.style.top = `${startY}px`;
        p.style.background = '#f87171';
        p.style.boxShadow = '0 0 6px rgba(239, 68, 68, 0.75)';
        vfx.appendChild(p);

        p.animate([
          { transform: 'translate(-50%, -50%) scale(0.9)', opacity: 0.95 },
          { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(0.2)`, opacity: 0 }
        ], { duration: 420, easing: 'ease-out', fill: 'forwards' });

        setTimeout(() => p.remove(), 460);
      }, delay);
    }
  }

  function spawnHealParticles(unitId) {
    const vfx = document.getElementById('vfx-layer');
    const center = getUnitCenterInBattlefield(unitId);
    const count = 13;

    for (let i = 0; i < count; i++) {
      const p = document.createElement('div');
      p.className = 'vfx-particle';
      const size = 4 + Math.random() * 4;
      const offsetX = (Math.random() - 0.5) * 46;
      const startY = center.y + 24 + Math.random() * 10;
      const riseY = -44 - Math.random() * 28;
      const color = i % 2 === 0 ? '#4ade80' : '#86efac';

      p.style.width = `${size}px`;
      p.style.height = `${size}px`;
      p.style.left = `${center.x + offsetX}px`;
      p.style.top = `${startY}px`;
      p.style.background = color;
      p.style.boxShadow = '0 0 8px rgba(74, 222, 128, 0.9)';
      vfx.appendChild(p);

      p.animate([
        { transform: 'translate(-50%, 0) scale(0.8)', opacity: 0 },
        { transform: `translate(-50%, ${riseY * 0.4}px) scale(1.1)`, opacity: 1, offset: 0.3 },
        { transform: `translate(-50%, ${riseY}px) scale(0.35)`, opacity: 0 }
      ], { duration: 680 + Math.random() * 240, delay: i * 28, easing: 'ease-out', fill: 'forwards' });

      setTimeout(() => p.remove(), 1050);
    }
  }

  function spawnStatEffect(unitId, isBuff) {
    const vfx = document.getElementById('vfx-layer');
    const center = getUnitCenterInBattlefield(unitId);
    const kindClass = isBuff ? 'is-buff' : 'is-debuff';

    const aura = document.createElement('div');
    aura.className = `stat-vfx-aura ${kindClass}`;
    aura.style.left = `${center.x}px`;
    aura.style.top = `${center.y}px`;

    for (let i = 0; i < 6; i++) {
      const streak = document.createElement('div');
      streak.className = `stat-vfx-streak ${kindClass}`;
      streak.style.left = `${14 + i * 13}%`;
      streak.style.top = '34%';
      streak.style.animationDelay = `${i * 45}ms`;
      aura.appendChild(streak);
    }

    for (let i = 0; i < 2; i++) {
      const chev = document.createElement('div');
      chev.className = `stat-vfx-chevron ${kindClass}`;
      chev.textContent = isBuff ? '▲' : '▼';
      chev.style.animationDelay = `${i * 140}ms`;
      aura.appendChild(chev);
    }

    vfx.appendChild(aura);
    setTimeout(() => aura.remove(), 920);
  }

  function renderStatusUnitCard(u) {
    const stats = [
      { key: 'atk', label: '공격력', val: global.BuffSystem.getEffectiveStat(u, 'atk'), base: u.baseAtk },
      { key: 'def', label: '방어력', val: global.BuffSystem.getEffectiveStat(u, 'def'), base: u.baseDef },
      { key: 'dmgTaken', label: '받는 피해', val: `${Math.round(global.BuffSystem.getEffectiveStat(u, 'dmgTaken') * 100)}%`, base: '100%' }
    ];

    const statHtml = stats.map((s) => {
      const trend = global.BuffSystem.getStatTrend(u, s.key);
      const colorCls =
        trend === 'up'
          ? 'text-orange-400 border-orange-500/45 bg-orange-950/35'
          : trend === 'down'
          ? 'text-sky-400 border-sky-500/45 bg-sky-950/35'
          : 'text-slate-200 border-slate-700 bg-slate-800/70';

      const mods = u.effects.statMods.filter((m) => m.stat === s.key);
      const expandKey = `${u.id}_${s.key}`;
      const isExpanded = expandedStatKeys.has(expandKey);

      const listHtml = isExpanded
        ? `<div class="mt-1.5 pl-2 border-l border-slate-600 space-y-1 text-[11px] text-slate-300">
            ${
              mods.length === 0
                ? '<div class="text-slate-500">적용 중인 효과 없음</div>'
                : mods.map((m) => `<div>• ${m.name}: ${global.BuffSystem.formatModLabel(m)}</div>`).join('')
            }
          </div>`
        : '';

      return `
        <div>
          <button type="button" class="stat-chip w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg border text-xs ${colorCls}" data-expand-key="${expandKey}">
            <span class="font-semibold">${s.label}</span>
            <span class="font-bold">${s.val} <span class="text-[10px] opacity-70 font-normal">(기본 ${s.base})</span></span>
          </button>
          ${listHtml}
        </div>
      `;
    }).join('');

    const extras = [];
    if (u.effects.stun > 0) extras.push(`<span class="px-2 py-0.5 rounded bg-amber-950/70 border border-amber-500/50 text-amber-300 text-[11px]">💫 기절 (지연 ${u.effects.stun})</span>`);
    u.effects.dots.forEach((d) => {
      const tLabel = d.timing === 'post_action' ? '행동 후' : '매 턴';
      extras.push(`<span class="px-2 py-0.5 rounded bg-rose-950/70 border border-rose-500/50 text-rose-300 text-[11px]">🩸 ${d.name} -${d.damage} (${tLabel}, ${d.turns}턴)</span>`);
    });

    return `
      <div class="p-3 rounded-xl bg-slate-900/90 border border-slate-700/80 ${!u.alive ? 'opacity-45' : ''}">
        <div class="flex items-center justify-between mb-2">
          <div class="flex items-center gap-2">
            <span class="text-xl">${u.icon}</span>
            <div>
              <div class="font-bold text-sm text-slate-100">${u.name}</div>
              <div class="text-[11px] text-slate-400">HP ${u.hp} / ${u.maxHp} · SPD ${u.spd} · CT ${u.ct}</div>
            </div>
          </div>
          ${!u.alive ? '<span class="text-xs font-bold text-rose-400">전투불능</span>' : ''}
        </div>
        <div class="space-y-1.5">${statHtml}</div>
        ${extras.length ? `<div class="flex flex-wrap gap-1 mt-2">${extras.join('')}</div>` : ''}
      </div>
    `;
  }

  function renderStatusModal() {
    const body = document.getElementById('status-modal-body');
    const st = global.BattleEngine.state;
    body.innerHTML = `
      <div class="space-y-2.5">
        <div class="text-xs font-bold uppercase tracking-wider text-sky-400">아군 진영</div>
        ${st.players.map(renderStatusUnitCard).join('')}
      </div>
      <div class="space-y-2.5">
        <div class="text-xs font-bold uppercase tracking-wider text-rose-400">적군 진영</div>
        ${st.enemies.map(renderStatusUnitCard).join('')}
      </div>
    `;

    body.querySelectorAll('.stat-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.expandKey;
        if (expandedStatKeys.has(key)) expandedStatKeys.delete(key);
        else expandedStatKeys.add(key);
        renderStatusModal();
      });
    });
  }

  function isStatusModalOpen() {
    return document.getElementById('status-modal').classList.contains('is-