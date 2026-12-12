import {
  BarChart3, Receipt, Package, ShoppingCart, Link2, Users, FileUp, Truck, Warehouse, ClipboardCheck,
  LayoutGrid, MonitorPlay, Megaphone, ScanSearch, FileText, Banknote, Calculator, TrendingUp, Tag,
  UserRound, CalendarDays, Wallet, IdCard, KeyRound, Settings, History, Siren, Wrench, Trash2,
  ListChecks, Van, NotebookPen, Scale, Handshake, Wheat, BookOpen, Factory, Cog, FlaskConical,
  HardHat, Building2, Home, Search, Bell, Menu, Lock, ArrowRight, Ship, Store, ShieldCheck, Smartphone,
  type LucideIcon,
} from "lucide-react";

/** One icon set for the whole app (thin line icons, they take the text colour). Names are plain strings so server data can carry them. */
const ICONS: Record<string, LucideIcon> = {
  chart: BarChart3, receipt: Receipt, package: Package, cart: ShoppingCart, link: Link2, users: Users,
  upload: FileUp, truck: Truck, warehouse: Warehouse, count: ClipboardCheck, grid: LayoutGrid, tv: MonitorPlay,
  megaphone: Megaphone, trace: ScanSearch, invoice: FileText, cash: Banknote, calc: Calculator, trend: TrendingUp,
  tag: Tag, me: UserRound, calendar: CalendarDays, wallet: Wallet, id: IdCard, key: KeyRound, settings: Settings,
  history: History, siren: Siren, wrench: Wrench, trash: Trash2, checks: ListChecks, van: Van, notebook: NotebookPen,
  scale: Scale, handshake: Handshake, wheat: Wheat, recipe: BookOpen, factory: Factory, cog: Cog, flask: FlaskConical,
  hardhat: HardHat, office: Building2, home: Home, search: Search, bell: Bell, menu: Menu, lock: Lock, arrow: ArrowRight,
  ship: Ship, store: Store, shield: ShieldCheck, phone: Smartphone,
};

export function Icon({ name, size = 18, className }: { name: string; size?: number; className?: string }) {
  const C = ICONS[name] ?? LayoutGrid;
  return <C size={size} strokeWidth={1.9} className={className} aria-hidden />;
}
