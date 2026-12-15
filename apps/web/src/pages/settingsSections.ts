import Bell from '@lucide/svelte/icons/bell';
import Bot from '@lucide/svelte/icons/bot';
import Clock from '@lucide/svelte/icons/clock';
import LayoutGrid from '@lucide/svelte/icons/layout-grid';
import Plug from '@lucide/svelte/icons/plug';
import Laptop from '@lucide/svelte/icons/laptop';
import FolderKanban from '@lucide/svelte/icons/folder-kanban';
import UserRound from '@lucide/svelte/icons/user-round';
import type { SettingsSectionView } from '../components/types.ts';
import { SETTINGS_SECTIONS, type SettingsSection } from '../lib/routing/routes.ts';

const SECTION_VIEWS: Record<SettingsSection, Omit<SettingsSectionView, 'id'>> = {
  agents: { label: 'New agents', icon: Bot },
  accounts: { label: 'Claude accounts', icon: UserRound },
  idle: { label: 'Idle chats and handoff', icon: Clock },
  board: { label: 'Board', icon: LayoutGrid },
  projects: { label: 'Projects', icon: FolderKanban },
  mcp: { label: 'MCP', icon: Plug },
  machines: { label: 'Machines', icon: Laptop },
  notifications: { label: 'Notifications', icon: Bell },
};

/** The settings screen's sections, in order, for its list and the omni-search. */
export const SETTINGS_SECTION_VIEWS: readonly (SettingsSectionView & {
  readonly id: SettingsSection;
})[] = SETTINGS_SECTIONS.map((id) => ({ id, ...SECTION_VIEWS[id] }));
