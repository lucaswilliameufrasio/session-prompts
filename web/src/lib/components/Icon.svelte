<script lang="ts" module>
  // Inline stroke icons (16px grid, 1.5px stroke, currentColor), shapes after Lucide (ISC licence).
  export const ICONS = {
    search: '<circle cx="7" cy="7" r="4.5"/><path d="m13.5 13.5-3.2-3.2"/>',
    x: '<path d="M12 4 4 12M4 4l8 8"/>',
    copy: '<rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 5.5V3.5A1.5 1.5 0 0 0 9 2H3.5A1.5 1.5 0 0 0 2 3.5V9a1.5 1.5 0 0 0 1.5 1.5h2"/>',
    back: '<path d="M10 3 5 8l5 5"/>',
    chevron: '<path d="m4 6 4 4 4-4"/>',
    plus: '<path d="M8 3v10M3 8h10"/>',
    archive: '<rect x="2" y="3" width="12" height="3" rx="1"/><path d="M3 6v6.5A1.5 1.5 0 0 0 4.5 14h7a1.5 1.5 0 0 0 1.5-1.5V6M6.5 9h3"/>',
    play: '<path d="M5 3.5v9l7-4.5z"/>',
    history: '<path d="M2.5 8a5.5 5.5 0 1 0 1.6-3.9L2.5 5.7"/><path d="M2.5 2.5v3.2h3.2M8 5v3l2 1.5"/>',
    settings: '<circle cx="8" cy="8" r="2"/><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4"/>',
    list: '<path d="M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h.01M2.5 8h.01M2.5 12h.01"/>',
    ready: '<path d="M3 8.5 6.5 12 13 4.5"/>',
    terminal: '<path d="m3 5 3 3-3 3M8 11h5"/>',
    file: '<path d="M9.5 1.5H4A1.5 1.5 0 0 0 2.5 3v10A1.5 1.5 0 0 0 4 14.5h8a1.5 1.5 0 0 0 1.5-1.5V5.5z"/><path d="M9.5 1.5v4h4"/>',
    edit: '<path d="M11 2.5 13.5 5 6 12.5H3.5V10z"/>',
    menu: '<path d="M2.5 4h11M2.5 8h11M2.5 12h11"/>',
    sparkle: '<path d="M8 2v3M8 11v3M2 8h3M11 8h3M4 4l1.5 1.5M10.5 10.5 12 12M4 12l1.5-1.5M10.5 5.5 12 4"/>',
  } as const
  export type IconName = keyof typeof ICONS
</script>

<script lang="ts">
  let { name, size = 16 }: { name: IconName; size?: number } = $props()
</script>

<svg
  class="icon"
  width={size}
  height={size}
  viewBox="0 0 16 16"
  fill="none"
  stroke="currentColor"
  stroke-width="1.5"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
  focusable="false">{@html ICONS[name]}</svg>

<style>
  .icon {
    flex: none;
    display: inline-block;
    vertical-align: middle;
  }
</style>
