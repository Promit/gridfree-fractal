<script lang="ts">
  import type { LogEntry } from '../editor.svelte';
  import type { WriteOp } from '../model/types';

  let { log }: { log: LogEntry[] } = $props();

  const fmt = (op: WriteOp) => {
    if (op.kind === 'clear') return `clear  r${op.row + 1}c${op.col + 1}  (${op.was})`;
    if (op.kind === 'place') return `place  r${op.row + 1}c${op.col + 1}  ${op.name}${op.blockId >= 1024 ? ` ${op.blockId - 1024}` : ''}`;
    return `${op.connect ? 'cable ' : 'uncable'} r${op.srcRow + 1}c${op.srcCol + 1} → r${op.destRow + 1}c${op.srcCol + 2}`;
  };
  const icon: Record<LogEntry['status'], string> = { running: '…', ok: '✓', mismatch: '!', error: '✕', noop: '·' };
</script>

{#if !log.length}
  <p class="empty">Edits and the device writes they turn into show up here.</p>
{/if}
{#each log as entry (entry.id)}
  <details class="entry {entry.status}">
    <summary>
      <span class="st">{icon[entry.status]}</span>
      <span class="label">{entry.label}</span>
      <!-- a revert is one reload, not grid writes: no count -->
      {#if entry.ops.length || entry.status === 'noop'}
        <span class="n">{entry.status === 'running' ? `${entry.done}/${entry.ops.length}` : `${entry.ops.length} writes`}</span>
      {/if}
    </summary>
    {#if entry.note}<div class="note">{entry.note}</div>{/if}
    {#if entry.moved.length}<div class="note">Moved: {entry.moved.join(', ')}</div>{/if}
    {#if entry.strategy === 'compact'}<div class="note">Made room by sliding blocks into spare columns</div>{/if}
    <ol>
      {#each entry.ops as op, i}
        <li class:done={i < entry.done}>{fmt(op)}</li>
      {/each}
    </ol>
  </details>
{/each}

<style>
  .empty {
    color: var(--muted);
    font-size: 12px;
  }
  .entry {
    border-bottom: 1px solid var(--tile-border);
    padding: 6px 0;
    font-size: 12px;
  }
  summary {
    display: flex;
    gap: 8px;
    cursor: pointer;
    list-style: none;
  }
  .st {
    width: 14px;
    text-align: center;
  }
  .ok .st {
    color: var(--ok);
  }
  .error .st,
  .mismatch .st {
    color: var(--danger);
  }
  .label {
    flex: 1;
  }
  .n {
    color: var(--muted);
  }
  .note {
    color: var(--muted);
    margin: 4px 0 0 22px;
  }
  ol {
    margin: 6px 0 0 22px;
    padding: 0 0 0 14px;
    font-family: ui-monospace, monospace;
    font-size: 11px;
    color: var(--muted);
  }
  li.done {
    color: var(--text);
  }
</style>
