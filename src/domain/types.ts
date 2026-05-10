export type Phase = "setup" | "intel" | "bid" | "reveal" | "finished";

export type AuctionMode = "open" | "ranked";

export type VenueId =
  | "rookie"
  | "city"
  | "premium"
  | "black-gold"
  | "practice-eight";

export type MatchFormat = "single" | "eight-run";

export type ItemQuality = "残损" | "普通" | "良好" | "精品" | "孤品";

export type ItemFormat = "单件" | "套装" | "箱装" | "票据" | "器械" | "影像" | "饰品";

export type WarehouseScanMode = "covered" | "size" | "quality" | "identity" | "full";

export type RoleId =
  | "ethan"
  | "raven"
  | "isabella"
  | "elsa"
  | "oilman"
  | "victor"
  | "oldman"
  | "sophie"
  | "maria"
  | "wuqiling";

export type PlayerStyle =
  | "human"
  | "conservative"
  | "aggressive"
  | "valuer"
  | "bluffer"
  | "sniper";

export type IntelAction = ToolId | "save";

export type ToolId =
  | "baoguang4"
  | "baoguang6"
  | "baoguang8"
  | "avgGrid"
  | "goldAvgGrid"
  | "deepGrid"
  | "giantCheck"
  | "cultureCraft"
  | "lowValueSight"
  | "valueRange"
  | "randomCheck"
  | "trafficMark"
  | "finalQuality";

export interface RoleDefinition {
  id: RoleId;
  name: string;
  abilityName: string;
  abilityText: string;
  playstyle: string;
}

export interface ToolDefinition {
  id: ToolId;
  name: string;
  category: string;
  abilityText: string;
}

export interface Clue {
  text: string;
  truth: boolean;
}

export interface LotContent {
  catalogId?: string;
  name: string;
  value: number;
  rarity: "普通" | "精良" | "稀有" | "史诗";
  quality?: ItemQuality;
  format?: ItemFormat;
  width?: number;
  height?: number;
  imageUrl?: string;
  referencePrice?: number;
  recyclePrice?: number;
}

export interface CatalogItemDefinition {
  id: string;
  category: string;
  name: string;
  width: number;
  height: number;
  quality: ItemQuality;
  rarity: LotContent["rarity"];
  format: ItemFormat;
  referencePrice: number;
  recyclePrice: number;
  imageUrl?: string;
  tags?: string[];
}

export interface WarehouseItem extends LotContent {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LotTemplate {
  id: string;
  name: string;
  category: string;
  hook: string;
  visibleAge: string;
  visibleWear: string;
  visibleHeat: string;
  publicClues: Clue[];
  contents: LotContent[];
  fakeRisk: number;
  tags: string[];
}

export interface LotInstance extends LotTemplate {
  round: number;
  warehouseCols: number;
  warehouseRows: number;
  referencePrice: number;
  trueValue: number;
  contents: WarehouseItem[];
}

export interface PlayerState {
  id: string;
  name: string;
  isHuman: boolean;
  style: PlayerStyle;
  roleId: RoleId;
  cash: number;
  debt: number;
  actionPoints: number;
  skillCharges: number;
  inventory: LotInstance[];
  lastBid: number | null;
  lastIntel: string;
  aiIntel: AiIntelMemory | null;
}

export interface AiIntelMemory {
  action: IntelAction;
  estimateLow: number;
  estimateHigh: number;
  bidAnchor: number;
  confidence: number;
  perceivedRisk: number;
  marketHeat: number;
  knownItemCount: number;
  source: string;
}

export interface AuctionRecord {
  round: number;
  lotName: string;
  auctionMode: AuctionMode;
  winnerId: string | null;
  winningBid: number;
  bidStepIndex: number;
  bidMultiplier: number;
  referencePrice: number;
  trueValue: number;
  profit: number;
  bids: Record<string, number>;
  actions: Record<string, string>;
  messages: string[];
}

export interface BidSnapshot {
  round: number;
  stepIndex: number;
  bidMultiplier: number;
  threshold: number;
  bids: Record<string, number>;
  qualifiedIds: string[];
  winnerId: string | null;
  settled: boolean;
}

export interface GameState {
  phase: Phase;
  selectedRoleId: RoleId;
  selectedAuctionMode: AuctionMode;
  selectedVenueId: VenueId;
  currentBidStepIndex: number;
  warehouseScanMode: WarehouseScanMode;
  roundIndex: number;
  totalRounds: number;
  currentLot: LotInstance | null;
  players: PlayerState[];
  publicRumors: string[];
  notes: string[];
  records: AuctionRecord[];
  messages: string[];
  currentActions: Record<string, string>;
  jammedPlayerIds: string[];
  revealedShapeItemIds: string[];
  revealedQualityItemIds: string[];
  revealedIdentityItemIds: string[];
  valueHints: string[];
  winnerId: string | null;
  winningBid: number;
  humanBid: number;
  lastBidSnapshot: BidSnapshot | null;
  seed: number;
}

export interface PlayerProfile {
  id: string;
  nickname: string;
  cash: number;
  debt: number;
  assetValue: number;
  reputation: number;
  unlockedVenueIds: string[];
  warehouse: PlayerWarehouseState;
}

export interface PlayerWarehouseState {
  level: number;
  cols: number;
  rows: number;
  usedCells: number;
  capacityCells: number;
  overflowCells: number;
  overflowItemCount: number;
  upgradeCost: number | null;
  nextCols: number | null;
  nextRows: number | null;
}

export interface VenueDefinition {
  id: VenueId;
  name: string;
  description: string;
  minCash: number;
  entryFee: number;
  tableStake: number;
  startingCash: number;
  rounds: number;
  matchFormat: MatchFormat;
  sizeLabel: string;
  highValueBias: number;
  status: "available" | "reserved";
}

export interface TradeOrder {
  id: string;
  sellerId: string;
  sellerName: string;
  itemId: string;
  itemName: string;
  kind: MetaInventoryKind;
  category?: string;
  amount: number;
  price: number;
  quality?: ItemQuality;
  format?: ItemFormat;
  width?: number;
  height?: number;
  imageUrl?: string;
  referencePrice?: number;
  recyclePrice?: number;
  createdAt?: number;
  soldAt?: number;
  status: "listed" | "sold" | "cancelled";
}

export interface CraftRecipe {
  id: string;
  name: string;
  inputs: Array<{ itemId: string; amount: number }>;
  output: { itemId: string; amount: number; name: string };
  station: "appraisal" | "workshop" | "broker";
}

export type MetaInventoryKind = "loot" | "tool" | "material";

export interface MetaInventoryItem {
  id: string;
  itemId: string;
  name: string;
  kind: MetaInventoryKind;
  amount: number;
  value: number;
  category: string;
  quality?: ItemQuality;
  format?: ItemFormat;
  toolId?: ToolId;
  source?: string;
  width?: number;
  height?: number;
  imageUrl?: string;
  referencePrice?: number;
  recyclePrice?: number;
  warehouseX?: number;
  warehouseY?: number;
  overflow?: boolean;
  listed: boolean;
}

export interface MatchClaimResult {
  ok: boolean;
  alreadyClaimed: boolean;
  cashDelta: number;
  debtDelta: number;
  itemsAdded: number;
  overflowItems: number;
  overflowCells: number;
  message: string;
}
