import AppWindow from '@lucide/svelte/icons/app-window';
import FileCode from '@lucide/svelte/icons/file-code';
import FileDiff from '@lucide/svelte/icons/file-diff';
import FlaskConical from '@lucide/svelte/icons/flask-conical';
import Forward from '@lucide/svelte/icons/forward';
import GitPullRequest from '@lucide/svelte/icons/git-pull-request';
import Image from '@lucide/svelte/icons/image';
import Lightbulb from '@lucide/svelte/icons/lightbulb';
import Link from '@lucide/svelte/icons/link';
import MapPin from '@lucide/svelte/icons/map-pin';
import Paperclip from '@lucide/svelte/icons/paperclip';
import StickyNote from '@lucide/svelte/icons/sticky-note';
import type { BoardItem, ItemKind } from '@modelboard/shared';
import type { Component } from 'svelte';
import type { IconComponent } from '../components/types.ts';
import DiffCardView from './DiffCardView.svelte';
import FileCardView from './FileCardView.svelte';
import FindingCard from './FindingCard.svelte';
import GithubCardView from './GithubCardView.svelte';
import HandoffCard from './HandoffCard.svelte';
import ImageCard from './ImageCard.svelte';
import LinkCard from './LinkCard.svelte';
import MockupCard from './MockupCard.svelte';
import NoteCardView from './NoteCardView.svelte';
import PointerCard from './PointerCard.svelte';
import TestResultCard from './TestResultCard.svelte';
import type { RailCardEntry, RailCardProps } from './types.ts';

/**
 * Card kinds in the context rail: kind → list icon and the view that replaces the rail's
 * overview when the card opens. A kind without an entry (the retired `agent` kind, or one a
 * plugin has not registered here) lists with a paperclip and opens to a short notice.
 */
export const RAIL_CARD_KINDS: { readonly [K in ItemKind]?: RailCardEntry<K> } = {
  note: { icon: StickyNote, view: NoteCardView },
  file: { icon: FileCode, view: FileCardView },
  diff: { icon: FileDiff, view: DiffCardView },
  github: { icon: GitPullRequest, view: GithubCardView },
  finding: { icon: Lightbulb, view: FindingCard },
  image: { icon: Image, view: ImageCard },
  mockup: { icon: AppWindow, view: MockupCard },
  test_result: { icon: FlaskConical, view: TestResultCard },
  handoff: { icon: Forward, view: HandoffCard },
  link: { icon: Link, view: LinkCard },
  pointer: { icon: MapPin, view: PointerCard },
};

export const cardIcon = (kind: ItemKind): IconComponent =>
  RAIL_CARD_KINDS[kind]?.icon ?? Paperclip;

/** The view for a card; each view takes only its own kind, which `card.kind` guarantees. */
export const railCardView = (card: BoardItem): Component<RailCardProps> | null =>
  (RAIL_CARD_KINDS[card.kind]?.view as Component<RailCardProps> | undefined) ?? null;
