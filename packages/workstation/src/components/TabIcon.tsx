import {
  ArchiveIcon, BellIcon, BookOpenIcon, BriefcaseIcon, Building2Icon, CalendarIcon, ChartColumnIcon, ChartLineIcon,
  CircleCheckIcon, CircleHelpIcon, ClipboardCheckIcon, ClipboardListIcon, ClockIcon, FileTextIcon, FilesIcon, FlagIcon,
  FlaskConicalIcon, FolderIcon, GitBranchIcon, GlobeIcon, HistoryIcon, InboxIcon, KanbanIcon, LayersIcon, LayoutGridIcon,
  LibraryIcon, LightbulbIcon, LinkIcon, ListChecksIcon, MailIcon, MapPinIcon, MessageSquareIcon, PencilIcon, PhoneIcon,
  QuoteIcon, ReceiptIcon, RouteIcon, ScaleIcon, SearchIcon, ShieldIcon, StarIcon, TableIcon, TagIcon, TargetIcon,
  UserRoundIcon, Volume2Icon, WalletIcon, WrenchIcon, type LucideIcon,
} from "lucide-react";
import type { TAB_ICONS } from "../../server/tab-icons.ts";

type TabIconName = (typeof TAB_ICONS)[number];

const ICONS: Record<TabIconName, LucideIcon> = {
  archive: ArchiveIcon, bell: BellIcon, "book-open": BookOpenIcon, briefcase: BriefcaseIcon, building: Building2Icon,
  calendar: CalendarIcon, "chart-column": ChartColumnIcon, "chart-line": ChartLineIcon, "circle-check": CircleCheckIcon,
  "circle-help": CircleHelpIcon, "clipboard-check": ClipboardCheckIcon, "clipboard-list": ClipboardListIcon, clock: ClockIcon,
  "file-text": FileTextIcon, files: FilesIcon, flag: FlagIcon, flask: FlaskConicalIcon, folder: FolderIcon,
  "git-branch": GitBranchIcon, globe: GlobeIcon, history: HistoryIcon, inbox: InboxIcon, kanban: KanbanIcon, layers: LayersIcon,
  "layout-grid": LayoutGridIcon, library: LibraryIcon, lightbulb: LightbulbIcon, link: LinkIcon, "list-checks": ListChecksIcon,
  mail: MailIcon, "map-pin": MapPinIcon, message: MessageSquareIcon, pencil: PencilIcon, phone: PhoneIcon, quote: QuoteIcon,
  receipt: ReceiptIcon, route: RouteIcon, scale: ScaleIcon, search: SearchIcon, shield: ShieldIcon, star: StarIcon,
  table: TableIcon, tag: TagIcon, target: TargetIcon, user: UserRoundIcon, volume: Volume2Icon, wallet: WalletIcon, wrench: WrenchIcon,
};

/** A plugin tab's mark: the icon it names, else its plugin's `logo`, a `data:` address, else its title's first letter. */
export function TabIcon({ icon, logo, title }: { icon: string | undefined; logo?: string; title: string }) {
  const Icon = icon !== undefined && Object.hasOwn(ICONS, icon) ? ICONS[icon as TabIconName] : undefined;
  if (Icon !== undefined) return <Icon aria-hidden data-tab-icon={icon} className="size-4 shrink-0" />;
  if (logo !== undefined) return <img src={logo} alt="" draggable={false} data-tab-icon="logo" className="size-5 shrink-0 rounded-sm" />;
  return <span aria-hidden className="font-mono text-sm font-semibold">{title.trim().charAt(0).toUpperCase()}</span>;
}
