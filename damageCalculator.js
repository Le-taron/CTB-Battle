(function (global) {
  const BASE_CRIT_CHANCE = 0.05;
  const CRIT_MULTIPLIER = 1.5;

  function calculateDamage(attacker, target, power, options = {}) {
    const atk = global.BuffSystem.getEffectiveStat(attacker, 'atk');
    const def = global.BuffSystem.getEffectiveStat(target, 'def');
    const dmgTakenMult = global.BuffSystem.getEffectiveStat(target, 'dmgTaken');

    const critChance = Math.min(1, BASE_CRIT_CHANCE + Number(options.critBonus || 0));
    const isCrit = Math.random() < critChance;

    let raw = (Number(power) * atk) / (def + 100);
    raw *= dmgTakenMult;
    if (isCrit) {
      raw *= CRIT_MULTIPLIER;
    }

    const variance = 0.96 + Math.random() * 0.08;
    const finalDamage = Math.max(1, Math.round(raw * variance));

    return {
      damage: finalDamage,
      isCrit,
      atk,
      def,
      dmgTakenMult
    };
  }

  function calculateHeal(caster, power) {
    const atk = global.BuffSystem.getEffectiveStat(caster, 'atk');
    const raw = (Number(power) * atk) / 100;
    const variance = 0.97 + Math.random() * 0.06;
    return Math.max(1, Math.round(raw * variance));
  }

  global.DamageCalculator = {
    BASE_CRIT_CHANCE,
    CRIT_MULTIPLIER,
    calculateDamage,
    calculateHeal
  };
})(window);