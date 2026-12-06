<script lang="ts" module>
  export interface MenuItem {
    label: string;
    /** Shown on the right, as a hint ("Ctrl+X"); the app binds keys itself. */
    shortcut?: string;
    disabled?: boolean;
    /** Tooltip: what it does, or why it is greyed out. */
    title?: string;
    run?: () => void;
  }
  export interface Menu {
    label: string;
    items: MenuItem[];
  }
</script>

<script lang="ts">
  // A menu bar: a click opens a menu, and while one is open, pointing at another opens that instead.
  // Arrow keys move through the items and across the menus, Enter picks, Esc or a click elsewhere closes.
  let { menus }: { menus: Menu[] } = $props();

  let open = $state<number | null>(null);
  let bar = $state<HTMLElement>();

  const tops = () => [...(bar?.querySelectorAll<HTMLButtonElement>(':scope > .menu > .top') ?? [])];
  const items = () => [...(bar?.querySelectorAll<HTMLButtonElement>('.items [role="menuitem"]:not([aria-disabled="true"])') ?? [])];

  async function show(i: number | null, focusFirst = false) {
    open = i;
    if (i === null) return;
    await Promise.resolve();
    requestAnimationFrame(() => (focusFirst ? items()[0] : tops()[i])?.focus());
  }

  function pick(item: MenuItem) {
    if (item.disabled) return;
    open = null;
    item.run?.();
  }

  function keydown(ev: KeyboardEvent) {
    if (open === null) {
      const i = tops().indexOf(document.activeElement as HTMLButtonElement);
      if (i >= 0 && (ev.key === 'ArrowDown' || ev.key === 'Enter' || ev.key === ' ')) {
        ev.preventDefault();
        void show(i, true);
      }
      return;
    }
    const list = items();
    const at = list.indexOf(document.activeElement as HTMLButtonElement);
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation(); // the app's own Esc (clearing the selection) waits for the next one
      const i = open;
      open = null;
      tops()[i]?.focus();
    } else if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      if (!list.length) return;
      const step = ev.key === 'ArrowDown' ? 1 : -1;
      list[(at + step + list.length) % list.length].focus();
    } else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') {
      ev.preventDefault();
      void show((open + (ev.key === 'ArrowRight' ? 1 : -1) + menus.length) % menus.length, true);
    } else if (ev.key === 'Tab') {
      open = null;
    }
  }
</script>

<svelte:window
  onpointerdown={(ev) => {
    if (open !== null && !bar?.contains(ev.target as Node)) open = null;
  }}
/>

<div class="menubar" role="menubar" tabindex="-1" bind:this={bar} onkeydown={keydown}>
  {#each menus as menu, i}
    <div class="menu">
      <button
        class="top"
        class:on={open === i}
        aria-haspopup="menu"
        aria-expanded={open === i}
        onclick={() => show(open === i ? null : i)}
        onpointerenter={(ev) => {
          if (open !== null && open !== i && ev.pointerType === 'mouse') void show(i);
        }}>{menu.label}</button
      >
      {#if open === i}
        <div class="items" role="menu" aria-label={menu.label}>
          {#each menu.items as item}
            <button
              role="menuitem"
              aria-label={item.label}
              aria-keyshortcuts={item.shortcut?.replace('Ctrl', 'Control')}
              aria-disabled={item.disabled ? 'true' : undefined}
              class:disabled={item.disabled}
              title={item.title}
              onclick={() => pick(item)}
            >
              <span>{item.label}</span>
              {#if item.shortcut}<kbd>{item.shortcut}</kbd>{/if}
            </button>
          {/each}
        </div>
      {/if}
    </div>
  {/each}
</div>

<style>
  .menubar {
    display: flex;
    gap: 2px;
  }
  .menu {
    position: relative;
  }
  .top {
    background: transparent;
    border-color: transparent;
    padding: 5px 9px;
  }
  .top:hover,
  .top.on {
    background: var(--tile);
    border-color: var(--tile-border);
  }
  .items {
    position: absolute;
    top: calc(100% + 4px);
    left: 0;
    z-index: 25;
    min-width: 190px;
    padding: 4px;
    display: flex;
    flex-direction: column;
    background: var(--panel);
    border: 1px solid var(--tile-border);
    border-radius: 8px;
    box-shadow: 0 10px 28px rgb(0 0 0 / 0.5);
  }
  [role='menuitem'] {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 18px;
    text-align: left;
    background: transparent;
    border: 0;
    border-radius: 5px;
    padding: 6px 10px;
  }
  [role='menuitem']:hover:not(.disabled),
  [role='menuitem']:focus-visible {
    background: var(--tile);
    outline: none;
  }
  [role='menuitem'].disabled {
    opacity: 0.45;
    cursor: default;
  }
  kbd {
    font: inherit;
    font-size: 11px;
    color: var(--muted);
  }
  @media (pointer: coarse) {
    .top,
    [role='menuitem'] {
      min-height: 40px;
    }
  }
</style>
