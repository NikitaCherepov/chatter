import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppearanceDiceMode, AppearanceDiceStatus } from '../../main/appearance-shell-types';

function rollStatus(roll: number): AppearanceDiceStatus {
  if (roll === 1) return 'crit_fail';
  if (roll === 20) return 'crit';
  return roll >= 10 ? 'success' : 'fail';
}

export function useChatDice(composerScope: string) {
  const rollKey = 'chatter_dice_roll:' + composerScope;
  const [diceValue, setDiceValue] = useState<number | null>(null);
  const [diceStatus, setDiceStatus] = useState<AppearanceDiceStatus>('idle');
  const [diceMode, setDiceMode] = useState<AppearanceDiceMode>(() => {
    try {
      const saved = localStorage.getItem('chatter_dice_mode');
      if (saved === 'always_one' || saved === 'always_twenty') return saved;
    } catch {
      /* ignore */
    }
    return 'normal';
  });
  const diceAnimTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stopAnimation = useCallback(() => {
    if (diceAnimTimer.current) clearTimeout(diceAnimTimer.current);
    diceAnimTimer.current = null;
  }, []);

  const changeDiceMode = useCallback(
    (next: AppearanceDiceMode) => {
      stopAnimation();
      setDiceValue(null);
      setDiceStatus('idle');
      try {
        sessionStorage.removeItem(rollKey);
      } catch {
        /* ignore */
      }
      setDiceMode(next);
      try {
        localStorage.setItem('chatter_dice_mode', next);
      } catch {
        /* ignore */
      }
    },
    [stopAnimation, rollKey],
  );
  const cycleDiceMode = useCallback(() => {
    changeDiceMode(
      diceMode === 'normal' ? 'always_one' : diceMode === 'always_one' ? 'always_twenty' : 'normal',
    );
  }, [changeDiceMode, diceMode]);

  const startDiceRollAnimation = useCallback(() => {
    stopAnimation();
    setDiceStatus('rolling');
    setDiceValue(null);

    // Быстро крутим случайные числа, постепенно замедляясь.
    // Общая длительность ~1.2с.
    const totalDuration = 1200;
    const startTs = Date.now();
    const tick = () => {
      const elapsed = Date.now() - startTs;
      // Замедление: интервал растёт от 50мс до 220мс к концу
      const progress = Math.min(1, elapsed / totalDuration);
      const interval = 50 + Math.pow(progress, 2) * 170;
      setDiceValue(Math.floor(Math.random() * 20) + 1);
      if (elapsed < totalDuration) {
        diceAnimTimer.current = setTimeout(tick, interval);
      }
    };
    tick();
  }, [stopAnimation]);

  const finishDiceRoll = useCallback(
    (roll: number) => {
      stopAnimation();
      setDiceValue(roll);
      const status = rollStatus(roll);
      setDiceStatus(status);
      try {
        sessionStorage.setItem(rollKey, JSON.stringify({ roll, status }));
      } catch {
        /* ignore */
      }
    },
    [stopAnimation, rollKey],
  );

  // Восстанавливаем только бросок текущего чата.
  useEffect(() => {
    setDiceValue(null);
    setDiceStatus('idle');
    try {
      const saved = sessionStorage.getItem(rollKey);
      if (saved) {
        const parsed = JSON.parse(saved) as { roll: number };
        if (typeof parsed.roll === 'number' && parsed.roll >= 1 && parsed.roll <= 20) {
          setDiceValue(parsed.roll);
          setDiceStatus(rollStatus(parsed.roll));
        }
      }
    } catch {
      /* ignore */
    }
    return stopAnimation;
  }, [rollKey, stopAnimation]);

  return {
    diceMode,
    diceStatus,
    diceValue,
    changeDiceMode,
    cycleDiceMode,
    startDiceRollAnimation,
    finishDiceRoll,
  };
}
