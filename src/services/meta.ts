import { intelTools } from "../data/content";
import { CREDIT_LIMIT, money, VENUES } from "../domain/game";
import type {
  CraftRecipe,
  LotInstance,
  MatchClaimResult,
  MetaInventoryItem,
  PlayerProfile,
  PlayerWarehouseState,
  ToolId,
  TradeOrder,
  VenueDefinition,
} from "../domain/types";

interface LocalMetaProfile {
  id: string;
  nickname: string;
  cash: number;
  debt: number;
  reputation: number;
  warehouseLevel: number;
}

interface LocalMetaState {
  profile: LocalMetaProfile;
  inventory: MetaInventoryItem[];
  orders: TradeOrder[];
  claimedMatchIds: string[];
}

export interface MetaGameService {
  getProfile(playerId: string): Promise<PlayerProfile>;
  getWarehouse(playerId: string): Promise<PlayerWarehouseState>;
  getVenues(profile: PlayerProfile): Promise<VenueDefinition[]>;
  enterVenue(venueId: string, playerId: string): Promise<{ ok: boolean; message: string }>;
  getInventory(playerId: string): Promise<MetaInventoryItem[]>;
  listTradeOrders(): Promise<TradeOrder[]>;
  createTradeOrder(input: {
    sellerId: string;
    inventoryItemId: string;
    price: number;
  }): Promise<TradeOrder>;
  cancelTradeOrder(orderId: string): Promise<{ ok: boolean; message: string }>;
  buyTradeOrder(orderId: string, buyerId: string): Promise<{ ok: boolean; message: string }>;
  quickSellInventoryItem(
    inventoryItemId: string,
    amount?: number,
  ): Promise<{ ok: boolean; message: string; cashDelta: number }>;
  getCraftRecipes(): Promise<CraftRecipe[]>;
  craftItem(recipeId: string): Promise<{ ok: boolean; itemName?: string; message: string }>;
  consumeTool(toolId: ToolId): Promise<{ ok: boolean; message: string }>;
  upgradeWarehouse(playerId: string): Promise<{ ok: boolean; message: string }>;
  claimLotWin(input: {
    claimId: string;
    playerId: string;
    lot: LotInstance;
    winningBid: number;
  }): Promise<MatchClaimResult>;
  resetLocalData(): Promise<void>;
}

const STORAGE_KEY = "auction-king-web-meta-v2";
const LOCAL_PLAYER_ID = "local-player";
const SYSTEM_SELLER_ID = "system";

const MATERIAL_VALUES: Record<string, number> = {
  "antique-token": 900,
  "broker-note": 1200,
  "blank-card": 260,
  "red-seal": 4200,
  "scan-core": 3200,
};

const TOOL_VALUES: Record<ToolId, number> = {
  baoguang4: 3800,
  baoguang6: 7200,
  baoguang8: 11800,
  avgGrid: 1800,
  goldAvgGrid: 4600,
  deepGrid: 2600,
  giantCheck: 6400,
  cultureCraft: 4200,
  lowValueSight: 1600,
  valueRange: 3600,
  randomCheck: 1200,
  trafficMark: 2400,
  finalQuality: 15000,
};

const WAREHOUSE_LEVELS: Array<{
  level: number;
  cols: number;
  rows: number;
  upgradeCost: number | null;
}> = [
  { level: 1, cols: 8, rows: 5, upgradeCost: 38000 },
  { level: 2, cols: 9, rows: 6, upgradeCost: 86000 },
  { level: 3, cols: 10, rows: 7, upgradeCost: 180000 },
  { level: 4, cols: 12, rows: 8, upgradeCost: 360000 },
  { level: 5, cols: 14, rows: 10, upgradeCost: null },
];

const RECIPES: CraftRecipe[] = [
  {
    id: "recipe-baoguang4",
    name: "宝光4",
    station: "appraisal",
    inputs: [
      { itemId: "antique-token", amount: 2 },
      { itemId: "blank-card", amount: 2 },
    ],
    output: { itemId: "baoguang4", amount: 1, name: "宝光4" },
  },
  {
    id: "recipe-value-range",
    name: "价值区间",
    station: "appraisal",
    inputs: [
      { itemId: "broker-note", amount: 2 },
      { itemId: "scan-core", amount: 1 },
    ],
    output: { itemId: "valueRange", amount: 1, name: "价值区间" },
  },
  {
    id: "recipe-giant-check",
    name: "巨物鉴定",
    station: "workshop",
    inputs: [
      { itemId: "antique-token", amount: 3 },
      { itemId: "scan-core", amount: 1 },
    ],
    output: { itemId: "giantCheck", amount: 1, name: "巨物鉴定" },
  },
  {
    id: "recipe-final-quality",
    name: "全品质补全",
    station: "broker",
    inputs: [
      { itemId: "red-seal", amount: 1 },
      { itemId: "baoguang8", amount: 1 },
      { itemId: "broker-note", amount: 2 },
    ],
    output: { itemId: "finalQuality", amount: 1, name: "全品质补全" },
  },
];

export class StubMetaGameService implements MetaGameService {
  async getProfile(playerId: string): Promise<PlayerProfile> {
    const state = this.readState(playerId);
    return this.profileWithProgress(state);
  }

  async getWarehouse(playerId: string): Promise<PlayerWarehouseState> {
    return warehouseStats(this.readState(playerId));
  }

  async getVenues(profile: PlayerProfile): Promise<VenueDefinition[]> {
    return VENUES.map((venue) => ({
      ...venue,
      status:
        venue.matchFormat === "eight-run" ||
        profile.assetValue >= venue.minCash ||
        profile.unlockedVenueIds.includes(venue.id)
          ? "available"
          : "reserved",
    }));
  }

  async enterVenue(venueId: string, playerId: string): Promise<{ ok: boolean; message: string }> {
    const state = this.readState(playerId);
    const profile = this.profileWithProgress(state);
    const venue = VENUES.find((entry) => entry.id === venueId);
    if (!venue) {
      return { ok: false, message: "场次不存在。" };
    }
    if (venue.matchFormat === "single" && profile.assetValue < venue.minCash) {
      return { ok: false, message: `${venue.name} 需要资产 ${money(venue.minCash)}。` };
    }
    if (
      venue.matchFormat === "single" &&
      state.profile.cash + Math.max(0, CREDIT_LIMIT - state.profile.debt) < venue.tableStake
    ) {
      return {
        ok: false,
        message: `${venue.name} 需要入桌资金 ${money(venue.tableStake)}（现金 + 剩余信用）。`,
      };
    }
    if (venue.matchFormat === "single" && profile.warehouse.overflowItemCount > 0) {
      return {
        ok: false,
        message: `玩家仓库还有 ${profile.warehouse.overflowItemCount} 件溢出藏品，先出售、上架或升级仓库。`,
      };
    }
    if (venue.entryFee > 0 && state.profile.cash < venue.entryFee) {
      return { ok: false, message: `现金不足，报名费需要 ${money(venue.entryFee)}。` };
    }
    if (venue.matchFormat === "single" && venue.entryFee > 0) {
      state.profile.cash -= venue.entryFee;
      this.writeState(state);
      return { ok: true, message: `进入 ${venue.name}，扣除报名费 ${money(venue.entryFee)}。` };
    }
    return { ok: true, message: `进入 ${venue.name}。` };
  }

  async getInventory(playerId: string): Promise<MetaInventoryItem[]> {
    return this.readState(playerId).inventory;
  }

  async listTradeOrders(): Promise<TradeOrder[]> {
    return this.readState().orders;
  }

  async createTradeOrder(input: {
    sellerId: string;
    inventoryItemId: string;
    price: number;
  }): Promise<TradeOrder> {
    const state = this.readState(input.sellerId);
    const item = state.inventory.find((entry) => entry.id === input.inventoryItemId);
    if (!item || item.listed || item.amount <= 0) {
      throw new Error("该物品无法上架。");
    }

    const order: TradeOrder = {
      id: `order-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      sellerId: state.profile.id,
      sellerName: state.profile.nickname,
      itemId: item.id,
      itemName: item.name,
      kind: item.kind,
      category: item.category,
      amount: item.amount,
      price: Math.max(100, Math.round(input.price / 100) * 100),
      quality: item.quality,
      format: item.format,
      width: item.width,
      height: item.height,
      imageUrl: item.imageUrl,
      referencePrice: item.referencePrice,
      recyclePrice: item.recyclePrice,
      createdAt: Date.now(),
      status: "listed",
    };

    item.listed = true;
    item.overflow = false;
    item.warehouseX = undefined;
    item.warehouseY = undefined;
    state.orders.unshift(order);
    reflowWarehouse(state);
    this.writeState(state);
    return order;
  }

  async cancelTradeOrder(orderId: string): Promise<{ ok: boolean; message: string }> {
    const state = this.readState();
    const order = state.orders.find((entry) => entry.id === orderId);
    if (!order || order.sellerId !== state.profile.id || order.status !== "listed") {
      return { ok: false, message: "这条挂单不能撤回。" };
    }
    order.status = "cancelled";
    const item = state.inventory.find((entry) => entry.id === order.itemId);
    if (item) {
      item.listed = false;
    }
    reflowWarehouse(state);
    this.writeState(state);
    return { ok: true, message: `${order.itemName} 已撤回。` };
  }

  async buyTradeOrder(orderId: string, buyerId: string): Promise<{ ok: boolean; message: string }> {
    const state = this.readState(buyerId);
    const order = state.orders.find((entry) => entry.id === orderId);
    if (!order || order.status !== "listed") {
      return { ok: false, message: "这条挂单已经失效。" };
    }
    if (order.sellerId === state.profile.id) {
      return { ok: false, message: "自己的挂单只能撤回。" };
    }
    if (state.profile.cash < order.price) {
      return { ok: false, message: "现金不足，买不了这件。" };
    }

    state.profile.cash -= order.price;
    order.status = "sold";
    order.soldAt = Date.now();
    this.addInventoryItem(state, {
      id: `inv-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      itemId: order.itemId.startsWith("sys-") ? order.itemId.replace(/^sys-/, "") : order.itemId,
      name: order.itemName,
      kind: order.kind,
      amount: order.amount,
      value: Math.round(order.price * 0.82),
      category: order.category ?? (order.kind === "tool" ? "情报道具" : order.kind === "material" ? "材料" : "藏品"),
      quality: order.quality,
      format: order.format,
      width: order.width,
      height: order.height,
      imageUrl: order.imageUrl,
      referencePrice: order.referencePrice,
      recyclePrice: order.recyclePrice,
      toolId: this.asToolId(order.itemId),
      source: "交易行",
      listed: false,
    });
    reflowWarehouse(state);
    this.writeState(state);
    return { ok: true, message: `买入 ${order.itemName}，花费 ${money(order.price)}。` };
  }

  async quickSellInventoryItem(
    inventoryItemId: string,
    amount = 1,
  ): Promise<{ ok: boolean; message: string; cashDelta: number }> {
    const state = this.readState();
    const item = state.inventory.find((entry) => entry.id === inventoryItemId);
    if (!item || item.listed) {
      return { ok: false, message: "这件物品暂时不能出售。", cashDelta: 0 };
    }
    const sellAmount = Math.min(Math.max(1, amount), item.amount);
    const recycleUnit = item.kind === "loot" ? item.recyclePrice ?? item.value * 0.86 : item.value * 0.86;
    const cashDelta = Math.max(100, Math.round((recycleUnit * sellAmount) / 100) * 100);
    item.amount -= sellAmount;
    state.profile.cash += cashDelta;
    state.inventory = state.inventory.filter((entry) => entry.amount > 0);
    reflowWarehouse(state);
    this.writeState(state);
    return { ok: true, message: `出售 ${item.name}，获得 ${money(cashDelta)}。`, cashDelta };
  }

  async getCraftRecipes(): Promise<CraftRecipe[]> {
    return RECIPES;
  }

  async craftItem(recipeId: string): Promise<{ ok: boolean; itemName?: string; message: string }> {
    const state = this.readState();
    const recipe = RECIPES.find((entry) => entry.id === recipeId);
    if (!recipe) {
      return { ok: false, message: "配方不存在。" };
    }
    const missing = recipe.inputs.find(
      (input) => this.countItem(state.inventory, input.itemId) < input.amount,
    );
    if (missing) {
      return { ok: false, message: "材料不足，先去拍仓或交易行补货。" };
    }

    recipe.inputs.forEach((input) => this.consumeItem(state, input.itemId, input.amount));
    const toolId = this.asToolId(recipe.output.itemId);
    this.addInventoryItem(state, {
      id: `inv-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      itemId: recipe.output.itemId,
      name: recipe.output.name,
      kind: toolId ? "tool" : "material",
      amount: recipe.output.amount,
      value: toolId ? TOOL_VALUES[toolId] : (MATERIAL_VALUES[recipe.output.itemId] ?? 800),
      category: toolId ? "情报道具" : "材料",
      toolId,
      source: "合成",
      listed: false,
    });
    this.writeState(state);
    return { ok: true, itemName: recipe.output.name, message: `${recipe.name} 合成完成。` };
  }

  async consumeTool(toolId: ToolId): Promise<{ ok: boolean; message: string }> {
    const state = this.readState();
    const item = state.inventory.find(
      (entry) => entry.kind === "tool" && entry.toolId === toolId && !entry.listed && entry.amount > 0,
    );
    if (!item) {
      return { ok: false, message: "这个道具库存不足。" };
    }
    item.amount -= 1;
    state.inventory = state.inventory.filter((entry) => entry.amount > 0);
    this.writeState(state);
    return { ok: true, message: `消耗 ${item.name}。` };
  }

  async upgradeWarehouse(playerId: string): Promise<{ ok: boolean; message: string }> {
    const state = this.readState(playerId);
    const current = warehouseLayout(state.profile.warehouseLevel);
    if (current.upgradeCost === null) {
      return { ok: false, message: "仓库已经升到当前原型上限。" };
    }
    if (state.profile.cash < current.upgradeCost) {
      return { ok: false, message: `现金不足，升级需要 ${money(current.upgradeCost)}。` };
    }

    state.profile.cash -= current.upgradeCost;
    state.profile.warehouseLevel = Math.min(
      current.level + 1,
      WAREHOUSE_LEVELS[WAREHOUSE_LEVELS.length - 1].level,
    );
    reflowWarehouse(state);
    const next = warehouseStats(state);
    this.writeState(state);
    return {
      ok: true,
      message: `仓库升级到 Lv.${next.level}，容量 ${next.cols}x${next.rows}。`,
    };
  }

  async claimLotWin(input: {
    claimId: string;
    playerId: string;
    lot: LotInstance;
    winningBid: number;
  }): Promise<MatchClaimResult> {
    const state = this.readState(input.playerId);
    if (state.claimedMatchIds.includes(input.claimId)) {
      return {
        ok: true,
        alreadyClaimed: true,
        cashDelta: 0,
        debtDelta: 0,
        itemsAdded: 0,
        overflowItems: warehouseStats(state).overflowItemCount,
        overflowCells: warehouseStats(state).overflowCells,
        message: "这仓已经入库过了。",
      };
    }

    const paidCash = Math.min(state.profile.cash, input.winningBid);
    const debtDelta = Math.max(0, input.winningBid - state.profile.cash);
    state.profile.cash -= paidCash;
    state.profile.debt += debtDelta;

    input.lot.contents.forEach((item) => {
      this.addInventoryItem(state, {
        id: `loot-${input.claimId}-${item.id}`,
        itemId: item.catalogId ?? `${item.name}-${item.format ?? "单件"}`,
        name: item.name,
        kind: "loot",
        amount: 1,
        value: item.value,
        category: input.lot.category,
        quality: item.quality,
        format: item.format,
        width: item.width,
        height: item.height,
        imageUrl: item.imageUrl,
        referencePrice: item.referencePrice ?? item.value,
        recyclePrice: item.recyclePrice,
        source: input.lot.name,
        listed: false,
      });
    });

    this.addPostMatchMaterials(state, input.lot);
    reflowWarehouse(state);
    const nextWarehouse = warehouseStats(state);
    state.profile.reputation += input.lot.contents.some((item) => item.quality === "孤品") ? 6 : 2;
    state.claimedMatchIds.push(input.claimId);
    this.writeState(state);
    const overflowText =
      nextWarehouse.overflowItemCount > 0
        ? `其中 ${nextWarehouse.overflowItemCount} 件暂在溢出区，清理后才能继续普通拍卖。`
        : `仓库占用 ${nextWarehouse.usedCells}/${nextWarehouse.capacityCells} 格。`;
    return {
      ok: true,
      alreadyClaimed: false,
      cashDelta: -input.winningBid,
      debtDelta,
      itemsAdded: input.lot.contents.length,
      overflowItems: nextWarehouse.overflowItemCount,
      overflowCells: nextWarehouse.overflowCells,
      message: `已入库 ${input.lot.contents.length} 件藏品，拍款 ${money(input.winningBid)} 已结算。${overflowText}`,
    };
  }

  async resetLocalData(): Promise<void> {
    window.localStorage.removeItem(STORAGE_KEY);
  }

  private readState(playerId = LOCAL_PLAYER_ID): LocalMetaState {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const fresh = createInitialState(playerId);
      this.writeState(fresh);
      return fresh;
    }
    try {
      const normalized = normalizeState(JSON.parse(raw) as LocalMetaState, playerId);
      this.writeState(normalized);
      return normalized;
    } catch {
      const fresh = createInitialState(playerId);
      this.writeState(fresh);
      return fresh;
    }
  }

  private writeState(state: LocalMetaState): void {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  private profileWithProgress(state: LocalMetaState): PlayerProfile {
    const warehouse = warehouseStats(state);
    const assetValue = state.profile.cash - state.profile.debt + inventoryAssetValue(state.inventory);
    const unlockedVenueIds = VENUES.filter(
      (venue) => venue.matchFormat === "eight-run" || assetValue >= venue.minCash,
    ).map((venue) => venue.id);
    return {
      ...state.profile,
      assetValue,
      unlockedVenueIds,
      warehouse,
    };
  }

  private addInventoryItem(state: LocalMetaState, item: MetaInventoryItem): void {
    if (item.kind === "loot") {
      state.inventory.push(item);
      return;
    }
    const stack = state.inventory.find(
      (entry) =>
        !entry.listed &&
        entry.kind !== "loot" &&
        entry.itemId === item.itemId &&
        entry.kind === item.kind,
    );
    if (stack) {
      stack.amount += item.amount;
      return;
    }
    state.inventory.unshift(item);
  }

  private countItem(inventory: MetaInventoryItem[], itemId: string): number {
    return inventory
      .filter((item) => !item.listed && item.itemId === itemId)
      .reduce((sum, item) => sum + item.amount, 0);
  }

  private consumeItem(state: LocalMetaState, itemId: string, amount: number): void {
    let remaining = amount;
    for (const item of state.inventory) {
      if (remaining <= 0 || item.listed || item.itemId !== itemId) {
        continue;
      }
      const used = Math.min(item.amount, remaining);
      item.amount -= used;
      remaining -= used;
    }
    state.inventory = state.inventory.filter((item) => item.amount > 0);
  }

  private asToolId(itemId: string): ToolId | undefined {
    const clean = itemId.replace(/^sys-/, "");
    return intelTools.some((tool) => tool.id === clean) ? (clean as ToolId) : undefined;
  }

  private addPostMatchMaterials(state: LocalMetaState, lot: LotInstance): void {
    const totalValue = lot.contents.reduce((sum, item) => sum + item.value, 0);
    const tokenCount = Math.max(1, Math.min(4, Math.floor(totalValue / 18000) + 1));
    this.addInventoryItem(state, materialItem("antique-token", "古董残片", tokenCount, "拍后拆解"));
    if (lot.contents.some((item) => ["精品", "孤品"].includes(item.quality ?? "普通"))) {
      this.addInventoryItem(state, materialItem("scan-core", "扫描芯片", 1, "高品质拆解"));
    }
    if (lot.contents.some((item) => item.quality === "孤品")) {
      this.addInventoryItem(state, materialItem("red-seal", "红封印记", 1, "孤品拆解"));
    }
  }
}

function createInitialState(playerId: string): LocalMetaState {
  return {
    profile: {
      id: playerId,
      nickname: "游客买家",
      cash: 62000,
      debt: 0,
      reputation: 0,
      warehouseLevel: 1,
    },
    inventory: [
      toolItem("baoguang4", 2, "开局配给"),
      toolItem("avgGrid", 1, "开局配给"),
      toolItem("deepGrid", 1, "开局配给"),
      toolItem("lowValueSight", 1, "开局配给"),
      materialItem("antique-token", "古董残片", 3, "开局材料"),
      materialItem("broker-note", "经纪人便签", 2, "开局材料"),
      materialItem("blank-card", "空白鉴定卡", 4, "开局材料"),
    ],
    orders: createSystemOrders(),
    claimedMatchIds: [],
  };
}

function normalizeState(state: LocalMetaState, playerId: string): LocalMetaState {
  const normalized: LocalMetaState = {
    profile: {
      id: state.profile?.id ?? playerId,
      nickname: state.profile?.nickname ?? "游客买家",
      cash: Number.isFinite(state.profile?.cash) ? state.profile.cash : 62000,
      debt: Number.isFinite(state.profile?.debt) ? state.profile.debt : 0,
      reputation: Number.isFinite(state.profile?.reputation) ? state.profile.reputation : 0,
      warehouseLevel: normalizeWarehouseLevel(state.profile?.warehouseLevel),
    },
    inventory: Array.isArray(state.inventory) ? state.inventory.map(normalizeInventoryItem) : [],
    orders:
      Array.isArray(state.orders) && state.orders.length > 0
        ? state.orders.map(normalizeTradeOrder)
        : createSystemOrders(),
    claimedMatchIds: Array.isArray(state.claimedMatchIds) ? state.claimedMatchIds : [],
  };
  reflowWarehouse(normalized);
  return normalized;
}

function createSystemOrders(): TradeOrder[] {
  return [
    systemOrder("sys-baoguang6", "baoguang6", "宝光6", "tool", 1, 7600),
    systemOrder("sys-valueRange", "valueRange", "价值区间", "tool", 1, 4200),
    systemOrder("sys-giantCheck", "giantCheck", "巨物鉴定", "tool", 1, 6900),
    systemOrder("sys-broker-note", "broker-note", "经纪人便签", "material", 2, 2600),
    systemOrder("sys-scan-core", "scan-core", "扫描芯片", "material", 1, 3600),
  ];
}

function systemOrder(
  id: string,
  itemId: string,
  itemName: string,
  kind: TradeOrder["kind"],
  amount: number,
  price: number,
): TradeOrder {
  return {
    id,
    sellerId: SYSTEM_SELLER_ID,
    sellerName: "系统行商",
    itemId,
    itemName,
    kind,
    amount,
    price,
    status: "listed",
  };
}

function toolItem(toolId: ToolId, amount: number, source: string): MetaInventoryItem {
  const tool = intelTools.find((entry) => entry.id === toolId);
  return {
    id: `tool-${toolId}`,
    itemId: toolId,
    name: tool?.name ?? toolId,
    kind: "tool",
    amount,
    value: TOOL_VALUES[toolId],
    category: tool?.category ?? "情报道具",
    toolId,
    source,
    listed: false,
  };
}

function materialItem(
  itemId: string,
  name: string,
  amount: number,
  source: string,
): MetaInventoryItem {
  return {
    id: `mat-${itemId}`,
    itemId,
    name,
    kind: "material",
    amount,
    value: MATERIAL_VALUES[itemId] ?? 800,
    category: "材料",
    source,
    listed: false,
  };
}

function normalizeInventoryItem(item: Partial<MetaInventoryItem>): MetaInventoryItem {
  const kind = item.kind === "loot" || item.kind === "tool" || item.kind === "material" ? item.kind : "loot";
  const amount = Number.isFinite(item.amount) ? Math.max(1, Math.floor(item.amount ?? 1)) : 1;
  const normalized: MetaInventoryItem = {
    id: item.id ?? `inv-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    itemId: item.itemId ?? item.id ?? "unknown-item",
    name: item.name ?? "未命名物品",
    kind,
    amount,
    value: Number.isFinite(item.value) ? Math.max(0, Math.round(item.value ?? 0)) : 0,
    category: item.category ?? (kind === "tool" ? "情报道具" : kind === "material" ? "材料" : "藏品"),
    quality: item.quality,
    format: item.format,
    toolId: item.toolId,
    source: item.source,
    width: kind === "loot" ? sanitizeDimension(item.width) : undefined,
    height: kind === "loot" ? sanitizeDimension(item.height) : undefined,
    imageUrl: item.imageUrl,
    referencePrice:
      kind === "loot" && Number.isFinite(item.referencePrice)
        ? Math.max(0, Math.round(item.referencePrice ?? 0))
        : undefined,
    recyclePrice:
      kind === "loot" && Number.isFinite(item.recyclePrice)
        ? Math.max(0, Math.round(item.recyclePrice ?? 0))
        : undefined,
    warehouseX: typeof item.warehouseX === "number" ? item.warehouseX : undefined,
    warehouseY: typeof item.warehouseY === "number" ? item.warehouseY : undefined,
    overflow: Boolean(item.overflow),
    listed: Boolean(item.listed),
  };
  if (kind !== "loot") {
    normalized.overflow = false;
    normalized.warehouseX = undefined;
    normalized.warehouseY = undefined;
  }
  return normalized;
}

function normalizeTradeOrder(order: Partial<TradeOrder>): TradeOrder {
  const kind =
    order.kind === "loot" || order.kind === "tool" || order.kind === "material"
      ? order.kind
      : "loot";
  const status =
    order.status === "sold" || order.status === "cancelled" || order.status === "listed"
      ? order.status
      : "listed";
    return {
      id: order.id ?? `order-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    sellerId: order.sellerId ?? SYSTEM_SELLER_ID,
    sellerName: order.sellerName ?? "系统行商",
    itemId: order.itemId ?? "unknown-order-item",
    itemName: order.itemName ?? "未命名挂单",
    kind,
    category: order.category,
    amount: Number.isFinite(order.amount) ? Math.max(1, Math.floor(order.amount ?? 1)) : 1,
    price: Number.isFinite(order.price) ? Math.max(100, Math.round(order.price ?? 100)) : 100,
    quality: order.quality,
    format: order.format,
    width: kind === "loot" ? sanitizeDimension(order.width) : undefined,
    height: kind === "loot" ? sanitizeDimension(order.height) : undefined,
    imageUrl: order.imageUrl,
    referencePrice:
      kind === "loot" && Number.isFinite(order.referencePrice)
        ? Math.max(0, Math.round(order.referencePrice ?? 0))
        : undefined,
      recyclePrice:
        kind === "loot" && Number.isFinite(order.recyclePrice)
          ? Math.max(0, Math.round(order.recyclePrice ?? 0))
          : undefined,
      createdAt: Number.isFinite(order.createdAt) ? Math.floor(order.createdAt ?? Date.now()) : Date.now(),
      soldAt: Number.isFinite(order.soldAt) ? Math.floor(order.soldAt ?? Date.now()) : undefined,
      status,
  };
}

function normalizeWarehouseLevel(level: number | undefined): number {
  if (!Number.isFinite(level)) {
    return 1;
  }
  const maxLevel = WAREHOUSE_LEVELS[WAREHOUSE_LEVELS.length - 1].level;
  return Math.min(maxLevel, Math.max(1, Math.floor(level ?? 1)));
}

function warehouseLayout(level: number): {
  level: number;
  cols: number;
  rows: number;
  upgradeCost: number | null;
} {
  const normalizedLevel = normalizeWarehouseLevel(level);
  return (
    WAREHOUSE_LEVELS.find((entry) => entry.level === normalizedLevel) ??
    WAREHOUSE_LEVELS[0]
  );
}

function warehouseStats(state: LocalMetaState): PlayerWarehouseState {
  const layout = warehouseLayout(state.profile.warehouseLevel);
  const activeLoot = state.inventory.filter(
    (item) => item.kind === "loot" && item.amount > 0 && !item.listed,
  );
  const overflowItems = activeLoot.filter((item) => item.overflow);
  const usedCells = activeLoot
    .filter((item) => !item.overflow)
    .reduce((sum, item) => sum + itemArea(item), 0);
  const overflowCells = overflowItems.reduce((sum, item) => sum + itemArea(item), 0);
  const next = layout.upgradeCost === null
    ? null
    : WAREHOUSE_LEVELS.find((entry) => entry.level === layout.level + 1) ?? null;
  return {
    level: layout.level,
    cols: layout.cols,
    rows: layout.rows,
    usedCells,
    capacityCells: layout.cols * layout.rows,
    overflowCells,
    overflowItemCount: overflowItems.length,
    upgradeCost: layout.upgradeCost,
    nextCols: next?.cols ?? null,
    nextRows: next?.rows ?? null,
  };
}

function reflowWarehouse(state: LocalMetaState): void {
  const layout = warehouseLayout(state.profile.warehouseLevel);
  const occupied = Array.from({ length: layout.rows }, () =>
    Array.from({ length: layout.cols }, () => false),
  );
  const loot = state.inventory.filter((item) => item.kind === "loot" && item.amount > 0);

  loot.forEach((item) => {
    item.width = Math.min(layout.cols, sanitizeDimension(item.width));
    item.height = Math.min(layout.rows, sanitizeDimension(item.height));
    if (item.listed) {
      clearStorageFields(item);
      return;
    }

    const position = firstFit(occupied, layout.cols, layout.rows, item.width, item.height);
    if (!position) {
      item.overflow = true;
      item.warehouseX = undefined;
      item.warehouseY = undefined;
      return;
    }

    markStorageCells(occupied, position.x, position.y, item.width, item.height);
    item.overflow = false;
    item.warehouseX = position.x;
    item.warehouseY = position.y;
  });
}

function firstFit(
  occupied: boolean[][],
  cols: number,
  rows: number,
  width: number,
  height: number,
): { x: number; y: number } | null {
  for (let y = 0; y <= rows - height; y += 1) {
    for (let x = 0; x <= cols - width; x += 1) {
      if (storageRectangleFree(occupied, x, y, width, height)) {
        return { x, y };
      }
    }
  }
  return null;
}

function storageRectangleFree(
  occupied: boolean[][],
  x: number,
  y: number,
  width: number,
  height: number,
): boolean {
  for (let yy = y; yy < y + height; yy += 1) {
    for (let xx = x; xx < x + width; xx += 1) {
      if (occupied[yy]?.[xx]) {
        return false;
      }
    }
  }
  return true;
}

function markStorageCells(
  occupied: boolean[][],
  x: number,
  y: number,
  width: number,
  height: number,
): void {
  for (let yy = y; yy < y + height; yy += 1) {
    for (let xx = x; xx < x + width; xx += 1) {
      occupied[yy][xx] = true;
    }
  }
}

function clearStorageFields(item: MetaInventoryItem): void {
  item.overflow = false;
  item.warehouseX = undefined;
  item.warehouseY = undefined;
}

function sanitizeDimension(value: number | undefined): number {
  return Number.isFinite(value) ? Math.max(1, Math.floor(value ?? 1)) : 1;
}

function itemArea(item: Pick<MetaInventoryItem, "width" | "height">): number {
  return sanitizeDimension(item.width) * sanitizeDimension(item.height);
}

function inventoryAssetValue(inventory: MetaInventoryItem[]): number {
  return inventory.reduce((sum, item) => {
    const listedPenalty = item.listed ? 0.96 : 0.86;
    return sum + Math.round(item.value * item.amount * listedPenalty);
  }, 0);
}
