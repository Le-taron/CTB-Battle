(function (global) {
  const BASE_SPEED_SCALE = 1.25; // 1배속 기준 0.8배 느린 전투 속도

  const state = {
    wave: 1,
    speedMult: 1,
    players: [],
    enemies: [],
    playerTemplates: [],
    mobTemplates: [],
    activeUnitId: null,
    selectedSkillIndex: null,
    focusedSkillIndex: 0,
    selectedTargetId: null,
    descOpen: false,
    isBusy: false,
    isDefeat: false,
    defeatTimer: null,
    logs: [],
    unreadLogs: 0
  };

  function sleep(ms) {
    const scaled = Math.max(25, Math.round((ms * BASE_SPEED_SCALE) / state.speedMult));
    return new Promise((resolve) => setTimeout(resolve, scaled));
  }

  function getDelay(ms) {
    return Math.max(25, Math.round((ms * BASE_SPEED_SCALE) / state.speedMult));
  }

  function addLog(text, type = 'info') {
    state.logs.unshift({
      time: new Date().toLocaleTimeString('ko-KR', { hour12: false, minute: '2-digit', second: '2-digit' }),
      text,
      type
    });
    if (state.logs.length > 80) state.logs.pop();
    if (!global.UI.isLogModalOpen()) {
      state.unreadLogs++;
      global.UI.renderLogBadge();
    } else {
      global.UI.renderLogModal();
    }
  }

  function createRuntimeUnit(template, faction, waveScale = 1, slotIndex = 0) {
    const hp = Math.round(template.hp * waveScale);
    const atk = Math.round(template.atk * (1 + (waveScale - 1) * 0.65));
    const def = Math.round(template.def * (1 + (waveScale - 1) * 0.45));
    const spd = template.spd;
    const initialCt = Math.max(12, Math.round(1000 / spd) + slotIndex * 2);

    return {
      id: `${faction}_${template.id}_${Math.random().toString(36).slice(2, 7)}`,
      templateId: template.id,
      name: template.name,
      icon: template.icon,
      faction,
      maxHp: hp,
      hp,
      baseAtk: atk,
      baseDef: def,
      spd,
      ct: initialCt,
      alive: true,
      pendingSkill: null,
      skills: JSON.parse(JSON.stringify(template.skills)),
      effects: global.BuffSystem.createUnitBuffState()
    };
  }

  async function loadJsonFiles() {
    const [unitIndexRes, mobIndexRes] = await Promise.all([
      fetch('resources/units/index.json'),
      fetch('resources/mobs/index.json')
    ]);
    if (!unitIndexRes.ok || !mobIndexRes.ok) {
      throw new Error('JSON 인덱스 파일을 불러오지 못했습니다.');
    }
    const unitFiles = await unitIndexRes.json();
    const mobFiles = await mobIndexRes.json();

    const [players, mobs] = await Promise.all([
      Promise.all(unitFiles.map((f) => fetch(`resources/units/${f}`).then((r) => r.json()))),
      Promise.all(mobFiles.map((f) => fetch(`resources/mobs/${f}`).then((r) => r.json())))
    ]);
    state.playerTemplates = players;
    state.mobTemplates = mobs;
  }

  function getAllUnits() {
    return [...state.players, ...state.enemies];
  }

  function getAliveUnits(faction = null) {
    return getAllUnits().filter((u) => u.alive && (!faction || u.faction === faction));
  }

  function getUnitById(id) {
    return getAllUnits().find((u) => u.id === id) || null;
  }

  function getEffectiveTimeToAct(unit) {
    return unit.ct + unit.effects.stun;
  }

  function sortTurnOrder(units) {
    return [...units].sort((a, b) => {
      const ta = getEffectiveTimeToAct(a);
      const tb = getEffectiveTimeToAct(b);
      if (ta !== tb) return ta - tb;
      if (b.spd !== a.spd) return b.spd - a.spd;
      if (a.faction !== b.faction) return a.faction === 'player' ? -1 : 1;
      return 0;
    });
  }

  function getNextActors() {
    const candidates = getAliveUnits().filter((u) => u.id !== state.activeUnitId);
    if (candidates.length === 0) {
      return { overallNextId: null, allyNextId: null, enemyNextId: null };
    }
    const sorted = sortTurnOrder(candidates);
    const overallNext = sorted[0] || null;
    const allyNext = sorted.find((u) => u.faction === 'player') || null;
    const enemyNext = sorted.find((u) => u.faction === 'enemy') || null;
    return {
      overallNextId: overallNext ? overallNext.id : null,
      allyNextId: allyNext ? allyNext.id : null,
      enemyNextId: enemyNext ? enemyNext.id : null
    };
  }

  function getValidTargets(caster, skill) {
    if (!skill) return [];
    if (skill.targetType === 'ally' || skill.targetType === 'all_allies') {
      return getAliveUnits(caster.faction);
    }
    if (skill.targetType === 'self') {
      return [caster];
    }
    const opp = caster.faction === 'player' ? 'enemy' : 'player';
    return getAliveUnits(opp);
  }

  function isAoeSkill(skill) {
    return Boolean(skill && (skill.targetType === 'all_enemies' || skill.targetType === 'all_allies' || skill.mechanism === 'aoeAttack'));
  }

  function applyStatEffects(target, effectsList) {
    if (!effectsList || !effectsList.length || !target.alive) return;
    let hasBuff = false;
    let hasDebuff = false;

    for (const eff of effectsList) {
      if (eff.kind === 'stat') {
        const added = global.BuffSystem.addStatMod(target, eff);
        if (added.beneficial) hasBuff = true;
        else hasDebuff = true;
        addLog(`${target.name}: ${global.BuffSystem.formatModLabel(added)}`, added.beneficial ? 'buff' : 'debuff');
      } else if (eff.kind === 'stun') {
        const delay = global.BuffSystem.addStun(target, eff.delay || 65);
        hasDebuff = true;
        addLog(`${target.name} 기절! (행동 쿨타임 +${delay} 지연)`, 'debuff');
      } else if (eff.kind === 'dot') {
        const addedDot = global.BuffSystem.addDot(target, eff);
        hasDebuff = true;
        const timingText = addedDot.timing === 'post_action' ? '행동 직후' : '매 턴';
        addLog(`${target.name}에게 ${addedDot.name} 부여 (${timingText} ${addedDot.damage} 피해, ${addedDot.turns}턴)`, 'debuff');
      }
    }

    if (hasBuff) {
      global.UI.spawnStatEffect(target.id, true);
      global.SoundManager.playBuff();
    }
    if (hasDebuff) {
      global.UI.spawnStatEffect(target.id, false);
      global.SoundManager.playDebuff();
    }
  }

  async function applyHit(attacker, target, power, options = {}) {
    if (!target || !target.alive) return;
    const prevHp = target.hp;
    const res = global.DamageCalculator.calculateDamage(attacker, target, power, options);
    target.hp = Math.max(0, target.hp - res.damage);

    global.SoundManager.playHit(res.isCrit);
    global.UI.animateUnit(target.id, 'anim-hit');
    global.UI.animateHpChange(target.id, prevHp, target.hp, target.maxHp, 'damage');
    global.UI.spawnDamageParticles(target.id, res.isCrit);
    global.UI.spawnFloatingText(target.id, `-${res.damage}`, res.isCrit ? 'dmg-crit' : 'dmg-normal');

    addLog(
      `${attacker.name} → ${target.name} ${res.damage} 피해${res.isCrit ? ' (치명타!)' : ''}`,
      res.isCrit ? 'crit' : 'damage'
    );

    if (target.hp <= 0) {
      target.alive = false;
      target.pendingSkill = null;
      addLog(`${target.name} 쓰러짐!`, 'ko');
    }
    global.UI.renderUnits();
  }

  async function applyHeal(caster, target, power) {
    if (!target || !target.alive) return;
    const prevHp = target.hp;
    const healAmount = global.DamageCalculator.calculateHeal(caster, power);
    target.hp = Math.min(target.maxHp, target.hp + healAmount);

    global.SoundManager.playHeal();
    global.UI.animateHpChange(target.id, prevHp, target.hp, target.maxHp, 'heal');
    global.UI.spawnHealParticles(target.id);
    global.UI.spawnFloatingText(target.id, `+${healAmount}`, 'heal-num');

    addLog(`${caster.name} → ${target.name} 체력 ${healAmount} 회복`, 'heal');
    global.UI.renderUnits();
  }

  async function triggerDotEffects(units, timing) {
    let triggeredAny = false;
    for (const unit of units) {
      if (!unit.alive) continue;
      const dots = global.BuffSystem.consumeDotsByTiming(unit, timing);
      for (const dot of dots) {
        if (!unit.alive) break;
        triggeredAny = true;
        const prevHp = unit.hp;
        unit.hp = Math.max(0, unit.hp - dot.damage);

        global.SoundManager.playDot();
        global.UI.animateHpChange(unit.id, prevHp, unit.hp, unit.maxHp, 'damage');
        global.UI.spawnDotParticles(unit.id);
        global.UI.spawnFloatingText(unit.id, `-${dot.damage}`, 'dmg-dot');
        addLog(`${unit.name} ${dot.name} 도트 피해 -${dot.damage}`, 'damage');

        if (unit.hp <= 0) {
          unit.alive = false;
          unit.pendingSkill = null;
          addLog(`${unit.name} 도트 피해로 쓰러짐!`, 'ko');
        }
        global.UI.renderUnits();
        await sleep(240);
      }
    }
    return triggeredAny;
  }

  function buildSkillContext() {
    return {
      sleep,
      applyHit,
      applyHeal,
      applyStatEffects,
      getAliveUnits,
      addLog,
      animateUnit: global.UI.animateUnit,
      spawnFloatingText: global.UI.spawnFloatingText
    };
  }

  async function executeSkill(caster, skill, primaryTarget) {
    state.isBusy = true;
    state.selectedSkillIndex = null;
    state.selectedTargetId = null;
    state.descOpen = false;
    global.UI.renderActionOverlay();

    const lungeClass = caster.faction === 'player' ? 'anim-lunge-right' : 'anim-lunge-left';
    global.UI.animateUnit(caster.id, lungeClass);
    global.UI.setTurnBanner(`${caster.name}의 [${skill.name}]!`);

    const ctx = buildSkillContext();
    await global.SkillRegistry.execute(skill.mechanism, caster, skill, primaryTarget, ctx);

    if (skill.selfEffects && caster.alive) {
      applyStatEffects(caster, skill.selfEffects);
    }

    if (caster.alive) {
      await triggerDotEffects([caster], 'post_action');
      global.BuffSystem.tickStatModsAfterAction(caster);
      const cdBase = Number(skill.cooldown || 110);
      caster.ct = Math.max(15, Math.round((cdBase * 100) / caster.spd));
    }

    await triggerDotEffects(getAliveUnits(), 'each_turn');
    await sleep(360);

    state.activeUnitId = null;
    global.UI.renderAll();

    const ended = await checkBattleEnd();
    if (!ended) {
      state.isBusy = false;
      processNextStep();
    }
  }

  async function executeDelayedRelease(caster) {
    state.isBusy = true;
    const pending = caster.pendingSkill;
    caster.pendingSkill = null;

    global.UI.setTurnBanner(`${caster.name}의 대기 기술 [${pending.skill.name}] 발동!`);
    const lungeClass = caster.faction === 'player' ? 'anim-lunge-right' : 'anim-lunge-left';
    global.UI.animateUnit(caster.id, lungeClass);

    let target = getUnitById(pending.targetId);
    if (!target || !target.alive) {
      const opp = caster.faction === 'player' ? 'enemy' : 'player';
      const aliveOpp = getAliveUnits(opp);
      target = aliveOpp[0] || null;
    }

    if (target) {
      await applyHit(caster, target, pending.skill.power, { critBonus: pending.skill.critBonus || 0.15 });
      if (pending.skill.targetEffects && target.alive) {
        applyStatEffects(target, pending.skill.targetEffects);
      }
    }

    if (caster.alive) {
      await triggerDotEffects([caster], 'post_action');
      global.BuffSystem.tickStatModsAfterAction(caster);
      caster.ct = Math.max(15, Math.round((Number(pending.skill.cooldown || 120) * 100) / caster.spd));
    }

    await triggerDotEffects(getAliveUnits(), 'each_turn');
    await sleep(380);

    state.activeUnitId = null;
    global.UI.renderAll();

    const ended = await checkBattleEnd();
    if (!ended) {
      state.isBusy = false;
      processNextStep();
    }
  }

  async function runAIAction(enemy) {
    state.isBusy = true;
    global.UI.setTurnBanner(`${enemy.name}의 행동`);
    global.UI.renderAll();
    await sleep(420);

    const skill = enemy.skills[Math.floor(Math.random() * enemy.skills.length)];
    const validTargets = getValidTargets(enemy, skill);
    if (validTargets.length === 0) {
      state.isBusy = false;
      return;
    }

    let chosenTarget = validTargets[Math.floor(Math.random() * validTargets.length)];
    if (skill.targetType === 'ally' || skill.targetType === 'all_allies') {
      chosenTarget = [...validTargets].sort((a, b) => (a.hp / a.maxHp) - (b.hp / b.maxHp))[0];
    }

    await executeSkill(enemy, skill, chosenTarget);
  }

  async function spawnEnemyWave(isNewWave = false) {
    const waveScale = 1 + (state.wave - 1) * 0.18;
    state.enemies = state.mobTemplates.map((tpl, idx) =>
      createRuntimeUnit(tpl, 'enemy', waveScale, idx)
    );

    if (isNewWave) {
      // 새 웨이브 돌입 시 플레이어 캐릭터 쿨타임 관련 상태 초기화
      state.players.forEach((p, idx) => {
        if (!p.alive) return;
        p.ct = Math.max(12, Math.round(1000 / p.spd) + idx * 2);
        p.pendingSkill = null;
        p.effects.stun = 0;
      });
      addLog(`=== WAVE ${state.wave} 시작! 아군 쿨타임 및 기절 상태 초기화 ===`, 'wave');
    }

    global.UI.updateWaveBadge(state.wave);
    global.UI.renderAll();

    if (isNewWave) {
      state.enemies.forEach((e) => global.UI.animateUnit(e.id, 'anim-enemy-rush'));
      await sleep(620);
    }
  }

  async function checkBattleEnd() {
    const alivePlayers = getAliveUnits('player');
    const aliveEnemies = getAliveUnits('enemy');

    if (alivePlayers.length === 0) {
      state.isDefeat = true;
      state.isBusy = true;
      addLog('아군이 전멸했습니다...', 'ko');
      global.UI.showDefeatOverlay();
      let remain = 5;
      global.UI.updateDefeatCountdown(remain);
      clearInterval(state.defeatTimer);
      state.defeatTimer = setInterval(() => {
        remain -= 1;
        global.UI.updateDefeatCountdown(Math.max(0, remain));
        if (remain <= 0) {
          clearInterval(state.defeatTimer);
          restartGame();
        }
      }, 1000);
      return true;
    }

    if (aliveEnemies.length === 0) {
      state.wave += 1;
      global.UI.setTurnBanner(`WAVE ${state.wave - 1} 클리어! 다음 적군 돌진 중...`);
      await sleep(700);
      await spawnEnemyWave(true);
      state.isBusy = false;
      processNextStep();
      return true;
    }

    return false;
  }

  function processNextStep() {
    if (state.isBusy || state.isDefeat) return;
    const alive = getAliveUnits();
    if (alive.length === 0) return;

    const ordered = sortTurnOrder(alive);
    const nextUnit = ordered[0];
    const dt = getEffectiveTimeToAct(nextUnit);

    if (dt > 0) {
      for (const u of alive) {
        if (u.effects.stun > 0) {
          const stunUsed = Math.min(u.effects.stun, dt);
          u.effects.stun -= stunUsed;
          const remainDt = dt - stunUsed;
          if (remainDt > 0) {
            u.ct = Math.max(0, u.ct - remainDt);
          }
        } else {
          u.ct = Math.max(0, u.ct - dt);
        }
      }
    }

    state.activeUnitId = nextUnit.id;
    global.UI.renderAll();

    if (nextUnit.pendingSkill) {
      executeDelayedRelease(nextUnit);
      return;
    }

    if (nextUnit.faction === 'player') {
      state.selectedSkillIndex = null;
      state.selectedTargetId = null;
      state.focusedSkillIndex = 0;
      state.descOpen = false;
      global.UI.setTurnBanner(`${nextUnit.name}의 차례 — 기술을 선택하세요`);
      global.UI.renderAll();
    } else {
      runAIAction(nextUnit);
    }
  }

  function selectSkill(skillIdx, fromKeyboard = false) {
    if (state.isBusy) return;
    const active = getUnitById(state.activeUnitId);
    if (!active || active.faction !== 'player') return;
    if (skillIdx < 0 || skillIdx >= active.skills.length) return;

    state.focusedSkillIndex = skillIdx;

    if (!fromKeyboard && state.selectedSkillIndex === skillIdx) {
      state.descOpen = !state.descOpen;
      global.SoundManager.playSelect();
      global.UI.renderAll();
      return;
    }

    state.selectedSkillIndex = skillIdx;
    state.descOpen = false;

    const skill = active.skills[skillIdx];
    const valid = getValidTargets(active, skill);
    state.selectedTargetId = fromKeyboard && valid.length > 0 ? valid[0].id : null;

    global.SoundManager.playSelect();
    global.UI.renderAll();
  }

  function handleTargetClick(targetId) {
    if (state.isBusy) return;
    const active = getUnitById(state.activeUnitId);
    if (!active || active.faction !== 'player' || state.selectedSkillIndex === null) return;

    const skill = active.skills[state.selectedSkillIndex];
    const valid = getValidTargets(active, skill);
    const target = valid.find((u) => u.id === targetId);
    if (!target) return;

    const aoe = isAoeSkill(skill);

    if (aoe) {
      if (state.selectedTargetId !== null) {
        executeSkill(active, skill, target);
      } else {
        state.selectedTargetId = target.id;
        global.SoundManager.playSelect();
        global.UI.renderAll();
      }
      return;
    }

    if (state.selectedTargetId === target.id) {
      executeSkill(active, skill, target);
    } else {
      state.selectedTargetId = target.id;
      global.SoundManager.playSelect();
      global.UI.renderAll();
    }
  }

  function cancelTargeting() {
    if (state.descOpen) {
      state.descOpen = false;
      global.SoundManager.playCancel();
      global.UI.renderAll();
      return;
    }
    if (state.selectedTargetId !== null || state.selectedSkillIndex !== null) {
      state.selectedTargetId = null;
      state.selectedSkillIndex = null;
      global.SoundManager.playCancel();
      global.UI.renderAll();
    }
  }

  function toggleSkillDesc() {
    if (state.isBusy) return;
    const active = getUnitById(state.activeUnitId);
    if (!active || active.faction !== 'player') return;
    state.descOpen = !state.descOpen;
    global.SoundManager.playSelect();
    global.UI.renderAll();
  }

  function navigateVertical(dir) {
    if (state.isBusy) return;
    const active = getUnitById(state.activeUnitId);
    if (!active || active.faction !== 'player') return;

    if (state.selectedSkillIndex === null) {
      const len = active.skills.length;
      state.focusedSkillIndex = (state.focusedSkillIndex + dir + len) % len;
      global.SoundManager.playSelect();
      global.UI.renderAll();
      return;
    }

    const skill = active.skills[state.selectedSkillIndex];
    const valid = getValidTargets(active, skill);
    if (valid.length === 0) return;

    const curIdx = valid.findIndex((u) => u.id === state.selectedTargetId);
    const nextIdx = curIdx === -1 ? 0 : (curIdx + dir + valid.length) % valid.length;
    state.selectedTargetId = valid[nextIdx].id;
    global.SoundManager.playSelect();
    global.UI.renderAll();
  }

  function confirmKeyboardAction() {
    if (state.isBusy) return;
    const active = getUnitById(state.activeUnitId);
    if (!active || active.faction !== 'player') return;

    if (state.selectedSkillIndex === null) {
      selectSkill(state.focusedSkillIndex, true);
      return;
    }

    const skill = active.skills[state.selectedSkillIndex];
    const valid = getValidTargets(active, skill);
    if (valid.length === 0) return;

    const target = valid.find((u) => u.id === state.selectedTargetId) || valid[0];
    if (!state.selectedTargetId) {
      state.selectedTargetId = target.id;
      global.SoundManager.playSelect();
      global.UI.renderAll();
    } else {
      executeSkill(active, skill, target);
    }
  }

  function toggleSpeed() {
    state.speedMult = state.speedMult === 1 ? 2 : 1;
    return state.speedMult;
  }

  async function restartGame() {
    clearInterval(state.defeatTimer);
    state.wave = 1;
    state.activeUnitId = null;
    state.selectedSkillIndex = null;
    state.focusedSkillIndex = 0;
    state.selectedTargetId = null;
    state.descOpen = false;
    state.isBusy = false;
    state.isDefeat = false;
    state.logs = [];
    state.unreadLogs = 0;

    global.UI.hideDefeatOverlay();
    global.UI.resetHpAnimCache();

    state.players = state.playerTemplates.map((tpl, idx) =>
      createRuntimeUnit(tpl, 'player', 1, idx)
    );
    await spawnEnemyWave(false);
    addLog('전투가 시작되었습니다!', 'wave');
    global.UI.renderAll();
    processNextStep();
  }

  async function init() {
    global.UI.bindGlobalEvents();
    try {
      await loadJsonFiles();
      await restartGame();
    } catch (err) {
      global.UI.setTurnBanner('JSON 로드 실패 — 웹 서버(Live Server / GitHub Pages)에서 열어주세요.');
      console.error(err);
    }
  }

  global.BattleEngine = {
    state,
    getDelay,
    getUnitById,
    getAliveUnits,
    getNextActors,
    getValidTargets,
    isAoeSkill,
    selectSkill,
    handleTargetClick,
    cancelTargeting,
    toggleSkillDesc,
    navigateVertical,
    confirmKeyboardAction,
    toggleSpeed,
    restartGame,
    init
  };

  window.addEventListener('DOMContentLoaded', () => {
    global.BattleEngine.init();
  });
})(window);