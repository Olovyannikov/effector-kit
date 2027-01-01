import { clearNode, createStore } from 'effector';
/**
 * Sid, который плагин Effector дал вызову фабрики, или `null`, если плагина нет.
 * Плагин оборачивает вызовы функций из пакетов, перечисленных в его опции `factories`,
 * в `withFactory({ sid, fn })`; внутри такого вызова sid юнитов получают этот префикс.
 */
export function factorySid(): string | null {
  const mark = '~';
  const $probe = createStore(null, { sid: mark, serialize: 'ignore' });
  const sid = $probe.sid ?? mark;

  clearNode($probe);

  return sid === mark ? null : sid.slice(0, -(mark.length + 1));
}
