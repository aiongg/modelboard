import FolderTree from '@lucide/svelte/icons/folder-tree';
import LayoutDashboard from '@lucide/svelte/icons/layout-dashboard';
import MessageSquare from '@lucide/svelte/icons/message-square';
import MessagesSquare from '@lucide/svelte/icons/messages-square';
import type { IconComponent, TabView } from '../components/types.ts';
import { TABS, type Tab } from '../lib/routing/tabs.ts';

const TAB_LOOKS: Record<Tab, { readonly label: string; readonly icon: IconComponent }> = {
  chats: { label: 'Chats', icon: MessagesSquare },
  chat: { label: 'Chat', icon: MessageSquare },
  files: { label: 'Files', icon: FolderTree },
  board: { label: 'Board', icon: LayoutDashboard },
};

/** Small screens' tab bar, with `current` marked and the Chats tab counting what needs the user. */
export const barTabs = (current: Tab | null, needingYou: number): TabView[] =>
  TABS.map((id) => ({
    id,
    ...TAB_LOOKS[id],
    current: id === current,
    badge: id === 'chats' ? needingYou : 0,
    badgeLabel: 'need you',
  }));
