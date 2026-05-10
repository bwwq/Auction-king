import { lotTemplates, roleNames } from "../data/content";
import { catalogItemToLotContent, itemCatalog } from "../data/itemCatalog";
import type {
  AiIntelMemory,
  AuctionRecord,
  AuctionMode,
  BidSnapshot,
  GameState,
  ItemFormat,
  ItemQuality,
  IntelAction,
  LotContent,
  LotInstance,
  LotTemplate,
  PlayerState,
  RoleId,
  ToolId,
  VenueDefinition,
  VenueId,
  WarehouseItem,
  WarehouseScanMode,
} from "./types";

const STARTING_CASH = 62000;
const CREDIT_LIMIT = 18000;
const AUCTION_MULTIPLIERS = [2, 1.6, 1.4, 1.2, 1.1, 1] as const;

const VENUES: VenueDefinition[] = [
  {
    id: "rookie",
    name: "入门单仓",
    description: "一仓一拍，低门槛，仓库偏小，大货和红货较少。",
    minCash: 0,
    entryFee: 0,
    tableStake: 62000,
    startingCash: 62000,
    rounds: 1,
    matchFormat: "single",
    sizeLabel: "小仓",
    highValueBias: 0,
    status: "available",
  },
  {
    id: "city",
    name: "城市中级场",
    description: "资产达标后进入，仓库更大，精品和高价大件更常见。",
    minCash: 120000,
    entryFee: 3000,
    tableStake: 120000,
    startingCash: 90000,
    rounds: 1,
    matchFormat: "single",
    sizeLabel: "中仓",
    highValueBias: 1,
    status: "reserved",
  },
  {
    id: "premium",
    name: "高阶大仓",
    description: "大仓博弈，巨物和高价值区更多，但红率仍受控。",
    minCash: 320000,
    entryFee: 9000,
    tableStake: 260000,
    startingCash: 140000,
    rounds: 1,
    matchFormat: "single",
    sizeLabel: "大仓",
    highValueBias: 2,
    status: "reserved",
  },
  {
    id: "black-gold",
    name: "黑金封仓",
    description: "最高级单仓场，仓库最大，大货密度最高，红货只小幅增多。",
    minCash: 800000,
    entryFee: 30000,
    tableStake: 600000,
    startingCash: 220000,
    rounds: 1,
    matchFormat: "single",
    sizeLabel: "封仓",
    highValueBias: 3,
    status: "reserved",
  },
  {
    id: "practice-eight",
    name: "八仓练习",
    description: "单独练习模式，不看局外资产，系统给固定资金和全道具配额自由搭配。",
    minCash: 0,
    entryFee: 0,
    tableStake: 80000,
    startingCash: 80000,
    rounds: 8,
    matchFormat: "eight-run",
    sizeLabel: "混合仓",
    highValueBias: 1,
    status: "available",
  },
];

export function money(value: number): string {
  const rounded = Math.round(value);
  return `￥${rounded.toLocaleString("zh-CN")}`;
}

export function remainingCredit(player: Pick<PlayerState, "debt">): number {
  return Math.max(0, CREDIT_LIMIT - player.debt);
}

export function playerBuyingPower(player: Pick<PlayerState, "cash" | "debt">): number {
  return player.cash + remainingCredit(player);
}

export function createSetupState(): GameState {
  return {
    phase: "setup",
    selectedRoleId: "ethan",
    selectedAuctionMode: "ranked",
    selectedVenueId: "rookie",
    currentBidStepIndex: 0,
    warehouseScanMode: "covered",
    roundIndex: 0,
    totalRounds: 8,
    currentLot: null,
    players: [],
    publicRumors: [],
    notes: [],
    records: [],
    messages: [],
    currentActions: {},
    jammedPlayerIds: [],
    revealedShapeItemIds: [],
    revealedQualityItemIds: [],
    revealedIdentityItemIds: [],
    valueHints: [],
    winnerId: null,
    winningBid: 0,
    humanBid: 0,
    lastBidSnapshot: null,
    seed: Date.now(),
  };
}

export function createMatch(roleId: RoleId): GameState {
  return createMatchWithMode(roleId, "ranked");
}

export function createMatchWithMode(
  roleId: RoleId,
  auctionMode: AuctionMode,
  venueId: VenueId = "rookie",
  initialHumanDebt = 0,
): GameState {
  const seed = Date.now() % 1_000_000;
  const venue = venueById(venueId);
  const players: PlayerState[] = [
    makePlayer("p1", "你", true, "human", roleId, venue.startingCash, initialHumanDebt),
    makePlayer("p2", "周老板", false, "conservative", "maria", venue.startingCash),
    makePlayer("p3", "林姐", false, "aggressive", "sophie", venue.startingCash),
    makePlayer("p4", "老陈", false, "valuer", "victor", venue.startingCash),
  ];
  const state: GameState = {
    phase: "intel",
    selectedRoleId: roleId,
    selectedAuctionMode: auctionMode,
    selectedVenueId: venue.id,
    currentBidStepIndex: 0,
    warehouseScanMode: "covered",
    roundIndex: 0,
    totalRounds: venue.rounds,
    currentLot: buildLot(0, seed, venue.id),
    players,
    publicRumors: [],
    notes: ["第一轮仓库开拍。每个仓库只能使用 1 个情报道具，然后进入倍率拍。"],
    records: [],
    messages: [
      `${auctionMode === "open" ? "明价场" : "暗价场"}开桌，本局为本地单机原型，另外三名玩家由 AI 托管。`,
      `${venue.name}：${venue.description}`,
    ],
    currentActions: {},
    jammedPlayerIds: [],
    revealedShapeItemIds: [],
    revealedQualityItemIds: [],
    revealedIdentityItemIds: [],
    valueHints: [],
    winnerId: null,
    winningBid: 0,
    humanBid: 0,
    lastBidSnapshot: null,
    seed,
  };
  return applyRolePassive(state);
}

export function selectRole(state: GameState, roleId: RoleId): GameState {
  return { ...state, selectedRoleId: roleId };
}

export function selectAuctionMode(
  state: GameState,
  auctionMode: AuctionMode,
): GameState {
  return { ...state, selectedAuctionMode: auctionMode };
}

export function selectVenue(state: GameState, venueId: VenueId): GameState {
  return { ...state, selectedVenueId: venueId };
}

export function humanPlayer(state: GameState): PlayerState {
  const human = state.players.find((player) => player.isHuman);
  if (!human) {
    throw new Error("Human player is missing.");
  }
  return human;
}

export function playerNetWorth(player: PlayerState): number {
  const inventoryValue = player.inventory.reduce(
    (sum, lot) => sum + lot.trueValue,
    0,
  );
  return player.cash - player.debt + inventoryValue;
}

export function sortedPlayers(players: PlayerState[]): PlayerState[] {
  return [...players].sort((a, b) => playerNetWorth(b) - playerNetWorth(a));
}

export function currentBidMultiplier(state: GameState): number {
  return AUCTION_MULTIPLIERS[state.currentBidStepIndex] ?? 1;
}

export function currentBidThreshold(state: GameState): number {
  if (!state.currentLot) {
    return 0;
  }
  return priceStep(state.currentLot.referencePrice * currentBidMultiplier(state));
}

export function isFinalBidStep(state: GameState): boolean {
  return state.currentBidStepIndex >= AUCTION_MULTIPLIERS.length - 1;
}

export function performIntelAction(
  state: GameState,
  action: IntelAction,
  targetId?: string,
): GameState {
  if (!state.currentLot || state.phase !== "intel") {
    return state;
  }

  const lot = state.currentLot;
  const human = humanPlayer(state);
  const messages: string[] = [];
  const notes = [...state.notes];
  const publicRumors = [...state.publicRumors];
  let warehouseScanMode = state.warehouseScanMode;
  let revealedShapeItemIds = [...state.revealedShapeItemIds];
  let revealedQualityItemIds = [...state.revealedQualityItemIds];
  let revealedIdentityItemIds = [...state.revealedIdentityItemIds];
  let valueHints = [...state.valueHints];
  const currentActions = {
    ...state.currentActions,
    [human.id]: actionLabel(action),
  };
  const jammedPlayerIds = [...state.jammedPlayerIds];

  if (action === "save") {
    const aiResult = runAiIntel(
      state.players,
      { ...state, jammedPlayerIds },
      lot,
      publicRumors,
      currentActions,
    );
    return {
      ...state,
      phase: "bid",
      players: aiResult.players.map((player) =>
        player.id === human.id ? { ...player, lastIntel: "未用道具" } : player,
      ),
      publicRumors: aiResult.publicRumors,
      messages: ["你没有使用道具，直接进入出价。", ...aiResult.messages, ...state.messages].slice(0, 16),
      currentActions: aiResult.actions,
      jammedPlayerIds,
      warehouseScanMode,
      revealedShapeItemIds,
      revealedQualityItemIds,
      revealedIdentityItemIds,
      valueHints,
      lastBidSnapshot: null,
    };
  }

  if (isToolAction(action)) {
    const tool = toolIntel(action, human.roleId, lot, state);
    notes.unshift(tool.note);
    warehouseScanMode = strongerScanMode(warehouseScanMode, tool.scanMode);
    revealedShapeItemIds = mergeIds(revealedShapeItemIds, tool.shapeItemIds);
    revealedQualityItemIds = mergeIds(revealedQualityItemIds, tool.qualityItemIds);
    revealedIdentityItemIds = mergeIds(revealedIdentityItemIds, tool.identityItemIds);
    valueHints = mergeTexts(valueHints, tool.valueHints);
    messages.push(`你使用了${actionLabel(action)}。`);
  }

  let players = state.players.map((player) =>
    player.id === human.id
      ? {
          ...player,
          lastIntel: actionLabel(action),
        }
      : player,
  );

  const aiResult = runAiIntel(players, { ...state, jammedPlayerIds }, lot, publicRumors, currentActions);
  players = aiResult.players;

  return {
    ...state,
    phase: "bid",
    currentBidStepIndex: 0,
    players,
    notes,
    publicRumors: aiResult.publicRumors,
    messages: [...messages, ...aiResult.messages, ...state.messages].slice(0, 16),
    currentActions: aiResult.actions,
    jammedPlayerIds,
    warehouseScanMode,
    revealedShapeItemIds,
    revealedQualityItemIds,
    revealedIdentityItemIds,
    valueHints,
    lastBidSnapshot: null,
  };
}

export function submitBid(state: GameState, bid: number): GameState {
  if (!state.currentLot || state.phase !== "bid") {
    return state;
  }

  const lot = state.currentLot;
  const available = playerBuyingPower(humanPlayer(state));
  const safeBid = Math.max(0, Math.min(Math.round(bid), available));
  const stepIndex = state.currentBidStepIndex;
  const multiplier = currentBidMultiplier(state);
  const threshold = currentBidThreshold(state);
  const finalStep = isFinalBidStep(state);
  const bids: Record<string, number> = {};
  const qualified: Array<{ id: string; bid: number }> = [];

  for (const player of state.players) {
    const reserveBid = player.isHuman
      ? safeBid
      : estimateAiBid(player, state, lot, state.jammedPlayerIds.includes(player.id));
    const minimumToBuy = threshold;
    const canBuy = reserveBid >= minimumToBuy;
    const actualBid = canBuy
      ? player.isHuman
        ? reserveBid
        : state.selectedAuctionMode === "open"
          ? Math.min(
              reserveBid,
              priceStep(threshold + aiStepPremium(state, player.id)),
            )
          : reserveBid
      : player.isHuman
        ? safeBid
        : 0;
    bids[player.id] = actualBid;
    if (canBuy) {
      qualified.push({ id: player.id, bid: actualBid });
    }
  }

  const baseBidSnapshot: BidSnapshot = {
    round: state.roundIndex + 1,
    stepIndex,
    bidMultiplier: multiplier,
    threshold,
    bids,
    qualifiedIds: qualified.map((entry) => entry.id),
    winnerId: null,
    settled: false,
  };

  if (qualified.length === 0 && !finalStep) {
    const nextStepIndex = Math.min(stepIndex + 1, AUCTION_MULTIPLIERS.length - 1);
    const nextMultiplier = AUCTION_MULTIPLIERS[nextStepIndex];
    return {
      ...state,
      currentBidStepIndex: nextStepIndex,
      humanBid: safeBid,
      lastBidSnapshot: baseBidSnapshot,
      messages: [
        ...bidFeedbackMessages(state.players, bids, null),
        `${multiplier.toFixed(1)}x 档无人直接拍下，降到 ${nextMultiplier.toFixed(1)}x。`,
        ...state.messages,
      ].slice(0, 16),
    };
  }

  const winningEntry = qualified.sort((a, b) => b.bid - a.bid)[0] ?? null;
  const winnerId = winningEntry?.id ?? null;
  const winningBid = winnerId ? bids[winnerId] : 0;
  const winner = winnerId
    ? state.players.find((player) => player.id === winnerId)
    : null;
  const profit = winnerId ? lot.trueValue - winningBid : 0;
  const resultMessage = winner
    ? state.selectedAuctionMode === "open"
      ? `${winner.name} 在 ${multiplier.toFixed(1)}x 档以 ${money(winningBid)} 拍下 ${lot.name}，即将开箱。`
      : `${winner.name} 在 ${multiplier.toFixed(1)}x 档成为出价第 1 名，拿下 ${lot.name}。`
    : `${lot.name} 最后一档无人达到参考价，流拍。`;
  const bidSnapshot: BidSnapshot = {
    ...baseBidSnapshot,
    winnerId,
    settled: true,
  };
  const messages = [
    resultMessage,
    ...bidFeedbackMessages(state.players, bids, winnerId),
    ...bidTableTalk(state.players, bids, winnerId, lot, state),
    ...state.messages,
  ].slice(0, 16);

  const players = state.players.map((player) => {
    const next = { ...player, lastBid: bids[player.id] };
    if (!winnerId || player.id !== winnerId) {
      return next;
    }
    const overCash = Math.max(0, winningBid - player.cash);
    const paidCash = Math.min(player.cash, winningBid);
    const refund = 0;
    return {
      ...next,
      cash: Math.max(0, player.cash - paidCash) + refund,
      debt: player.debt + overCash,
      inventory: [...player.inventory, lot],
    };
  });

  const record: AuctionRecord = {
    round: state.roundIndex + 1,
    lotName: lot.name,
    auctionMode: state.selectedAuctionMode,
    winnerId,
    winningBid,
    bidStepIndex: stepIndex,
    bidMultiplier: multiplier,
    referencePrice: lot.referencePrice,
    trueValue: lot.trueValue,
    profit,
    bids,
    actions: state.currentActions,
    messages: state.messages.slice(0, 6),
  };

  return {
    ...state,
    phase: "reveal",
    players,
    records: [...state.records, record],
    winnerId,
    winningBid,
    humanBid: safeBid,
    lastBidSnapshot: bidSnapshot,
    messages,
  };
}

export function nextRound(state: GameState): GameState {
  if (state.phase !== "reveal") {
    return state;
  }
  const nextIndex = state.roundIndex + 1;
  if (nextIndex >= state.totalRounds) {
    const venue = venueById(state.selectedVenueId);
    return {
      ...state,
      phase: "finished",
      messages: [
        venue.matchFormat === "eight-run" ? "拍卖结束，正在结算总资产。" : "本仓开完，正在结算盈亏。",
        ...state.messages,
      ].slice(0, 16),
    };
  }
  const nextState: GameState = {
    ...state,
    phase: "intel",
    roundIndex: nextIndex,
    currentLot: buildLot(nextIndex, state.seed, state.selectedVenueId),
    currentBidStepIndex: 0,
    warehouseScanMode: "covered",
    publicRumors: [],
    currentActions: {},
    jammedPlayerIds: [],
    revealedShapeItemIds: [],
    revealedQualityItemIds: [],
    revealedIdentityItemIds: [],
    valueHints: [],
    winnerId: null,
    winningBid: 0,
    humanBid: 0,
    lastBidSnapshot: null,
    players: state.players.map((player) => ({
      ...player,
      lastBid: null,
      lastIntel: "等待行动",
      aiIntel: null,
    })),
    notes: [
      `第 ${nextIndex + 1} 个仓库开拍。上一轮的心理账可以记着，但别把情绪带进出价。`,
      ...state.notes,
    ].slice(0, 12),
  };
  return applyRolePassive(nextState);
}

function makePlayer(
  id: string,
  name: string,
  isHuman: boolean,
  style: PlayerState["style"],
  roleId: RoleId,
  cash = STARTING_CASH,
  debt = 0,
): PlayerState {
  return {
    id,
    name,
    isHuman,
    style,
    roleId,
    cash,
    debt,
    actionPoints: 1,
    skillCharges: 2,
    inventory: [],
    lastBid: null,
    lastIntel: "等待行动",
    aiIntel: null,
  };
}

function applyRolePassive(state: GameState): GameState {
  const lot = state.currentLot;
  if (!lot) {
    return state;
  }
  const effect = rolePassiveIntel(state.selectedRoleId, lot, state);
  return applyIntelEffect(state, effect, true);
}

function venueById(venueId: VenueId): VenueDefinition {
  return VENUES.find((venue) => venue.id === venueId) ?? VENUES[0];
}

function venueWarehouseSize(venueId: VenueId): {
  minCols: number;
  maxCols: number;
  minRows: number;
  maxRows: number;
} {
  const sizes: Record<VenueId, { minCols: number; maxCols: number; minRows: number; maxRows: number }> = {
    rookie: { minCols: 4, maxCols: 6, minRows: 3, maxRows: 4 },
    city: { minCols: 5, maxCols: 7, minRows: 4, maxRows: 5 },
    premium: { minCols: 6, maxCols: 8, minRows: 4, maxRows: 6 },
    "black-gold": { minCols: 7, maxCols: 9, minRows: 5, maxRows: 7 },
    "practice-eight": { minCols: 4, maxCols: 7, minRows: 3, maxRows: 5 },
  };
  return sizes[venueId];
}

function buildLot(roundIndex: number, seed: number, venueId: VenueId): LotInstance {
  const venue = venueById(venueId);
  const template = lotTemplates[(roundIndex * 5 + seed) % lotTemplates.length];
  const rng = mulberry32(seed + roundIndex * 997);
  const size = venueWarehouseSize(venue.id);
  const warehouseCols = size.minCols + Math.floor(rng() * (size.maxCols - size.minCols + 1));
  const warehouseRows = size.minRows + Math.floor(rng() * (size.maxRows - size.minRows + 1));
  const contents = generateWarehouseItems(
    template,
    warehouseCols,
    warehouseRows,
    roundIndex,
    rng,
    venue,
  );
  const fakeTriggered = rng() < template.fakeRisk;
  const highestId = [...contents].sort((a, b) => b.value - a.value)[0]?.id;
  const adjustedContents = contents.map((item) =>
    fakeTriggered && item.id === highestId
      ? {
          ...item,
          name: `${item.name}（争议品）`,
          value: Math.max(20, Math.round(item.value * 0.22)),
          referencePrice: Math.max(20, Math.round((item.referencePrice ?? item.value) * 0.22)),
          recyclePrice: Math.max(20, Math.round((item.recyclePrice ?? item.value * 0.62) * 0.22)),
          quality: "残损" as const,
        }
      : item,
  );
  const adjustedTotal = adjustedContents.reduce((sum, item) => sum + item.value, 0);
  const referenceNoise = 0.52 + rng() * 0.24;
  return {
    ...template,
    round: roundIndex + 1,
    warehouseCols,
    warehouseRows,
    contents: adjustedContents,
    referencePrice: priceStep(Math.max(600, adjustedTotal * referenceNoise)),
    trueValue: adjustedTotal,
  };
}

function runAiIntel(
  players: PlayerState[],
  state: GameState,
  lot: LotInstance,
  publicRumors: string[],
  actions: Record<string, string>,
): {
  players: PlayerState[];
  publicRumors: string[];
  actions: Record<string, string>;
  messages: string[];
} {
  const messages: string[] = [];
  const nextRumors = [...publicRumors];
  const nextActions = { ...actions };
  const nextPlayers = players.map((player, index) => {
    if (player.isHuman) {
      return player;
    }
    const seed = state.seed + state.roundIndex + index;
    const jammed = state.jammedPlayerIds.includes(player.id);
    const action = chooseAiAction(player, state, lot, seed, jammed);
    const memory = buildAiIntelMemory(player, state, lot, action, seed, jammed);
    nextActions[player.id] = actionLabel(action);
    messages.push(aiIntelMessage(player, action, lot, state, index, memory));
    return { ...player, lastIntel: actionLabel(action), aiIntel: memory };
  });
  return {
    players: nextPlayers,
    publicRumors: nextRumors.slice(0, 4),
    actions: nextActions,
    messages,
  };
}

function chooseAiAction(
  player: PlayerState,
  state: GameState,
  lot: LotInstance,
  seed: number,
  jammed: boolean,
): IntelAction {
  const rng = mulberry32(seed);
  const highHeat = /很高|偏高/.test(lot.visibleHeat);
  const highRisk = lot.fakeRisk >= 0.2;
  const lateRound = state.roundIndex >= 3;
  const hasLargeItem = lot.contents.some((item) => item.width * item.height >= 4);
  const denseWarehouse = lot.contents.length >= Math.max(7, lot.warehouseCols);
  const culturalLot = lot.contents.some((item) => isCulturalItem(lot, item));
  const highValueLot = lot.trueValue >= lot.referencePrice * 1.35;
  const round = state.roundIndex + 1;

  if (!highValueLot && !highRisk && rng() < 0.16) {
    return "save";
  }
  if (player.roleId === "raven" && round >= 5) {
    return "finalQuality";
  }
  if (jammed) {
    return rng() > 0.35 ? "randomCheck" : "save";
  }
  if (player.roleId === "wuqiling" && culturalLot) {
    return rng() > 0.16 ? "cultureCraft" : "valueRange";
  }
  if (player.roleId === "oilman") {
    return denseWarehouse || hasLargeItem ? "goldAvgGrid" : "avgGrid";
  }
  if (player.roleId === "ethan") {
    if (denseWarehouse && rng() > 0.22) return "deepGrid";
    return highValueLot ? "baoguang6" : "avgGrid";
  }
  if (player.roleId === "victor" || player.style === "valuer") {
    if (hasLargeItem && rng() > 0.58) return "giantCheck";
    return lateRound || highValueLot || rng() > 0.28 ? "valueRange" : "baoguang4";
  }
  if (player.roleId === "isabella") {
    return highValueLot || rng() > 0.35 ? "baoguang6" : "randomCheck";
  }
  if (player.roleId === "maria" || player.style === "conservative") {
    if (highRisk) return rng() > 0.18 ? "lowValueSight" : "randomCheck";
    return rng() > 0.42 ? "lowValueSight" : "avgGrid";
  }
  if (player.roleId === "oldman") {
    return highValueLot || rng() > 0.38 ? "baoguang4" : "randomCheck";
  }
  if (player.roleId === "sophie" || player.style === "bluffer") {
    if (highHeat && rng() > 0.2) return "trafficMark";
    return rng() > 0.32 ? "randomCheck" : "save";
  }
  if (player.style === "aggressive") {
    if (highHeat && rng() > 0.35) return "trafficMark";
    if (hasLargeItem && rng() > 0.44) return "giantCheck";
    return highValueLot || rng() > 0.46 ? "baoguang8" : "save";
  }
  if (highRisk) return rng() > 0.28 ? "lowValueSight" : "randomCheck";
  return rng() > 0.35 ? "valueRange" : "save";
}

function buildAiIntelMemory(
  player: PlayerState,
  state: GameState,
  lot: LotInstance,
  action: IntelAction,
  seed: number,
  jammed: boolean,
): AiIntelMemory {
  const rng = mulberry32(seed * 13 + player.id.charCodeAt(1) * 97);
  const passiveEffect = rolePassiveIntel(player.roleId, lot, state);
  const actionEffect = aiActionIntelEffect(action, player.roleId, lot, state);
  const effect = combineIntelEffects(passiveEffect, actionEffect);
  const shapeIds = new Set(effect.shapeItemIds);
  const qualityIds = new Set(effect.qualityItemIds);
  const identityIds = new Set(effect.identityItemIds);
  const itemCount = Math.max(1, lot.contents.length);
  const shapeCount = lot.contents.filter((item) => shapeIds.has(item.id)).length;
  const qualityCount = lot.contents.filter((item) => qualityIds.has(item.id)).length;
  const identityCount = lot.contents.filter((item) => identityIds.has(item.id)).length;
  const coverage = clamp(
    (shapeCount * 0.15 + qualityCount * 0.38 + identityCount * 0.5) / itemCount,
    0,
    0.95,
  );
  const confidence = clamp(
    0.28 +
      coverage +
      roleConfidenceBonus(player.roleId) +
      actionConfidenceBonus(action) -
      (jammed ? 0.18 : 0),
    0.18,
    0.94,
  );
  const heat = clamp(publicMarketHeat(lot) + state.publicRumors.length * 0.035 + actionHeatShift(action), -0.12, 0.24);
  const riskMitigation = clamp(actionRiskMitigation(action) + roleRiskMitigation(player.roleId), 0, 0.86);
  const perceivedRisk = clamp(
    lot.fakeRisk * (1 - riskMitigation) + (rng() - 0.5) * (jammed ? 0.18 : 0.06),
    0,
    0.48,
  );
  const publicAnchor = lot.referencePrice * (1 + heat - perceivedRisk * 0.35);
  const informedAnchor =
    lot.trueValue * (0.86 + confidence * 0.22 + heat * 0.24 - perceivedRisk * 0.16);
  const visibleFloor = aiVisibleFloor(lot, effect);
  const bidAnchor = priceStep(Math.max(visibleFloor, lerp(publicAnchor, informedAnchor, confidence)));
  const spread = 0.14 + (1 - confidence) * 0.44 + perceivedRisk * 0.2 + (jammed ? 0.18 : 0);
  const estimateLow = priceStep(Math.max(100, bidAnchor * (1 - spread)));
  const estimateHigh = priceStep(bidAnchor * (1 + spread * 0.82));

  return {
    action,
    estimateLow,
    estimateHigh,
    bidAnchor,
    confidence,
    perceivedRisk,
    marketHeat: heat,
    knownItemCount: new Set([...effect.shapeItemIds, ...effect.qualityItemIds, ...effect.identityItemIds]).size,
    source: aiIntelSource(player, action, effect),
  };
}

function aiActionIntelEffect(
  action: IntelAction,
  roleId: RoleId,
  lot: LotInstance,
  state: GameState,
): IntelEffect {
  if (isToolAction(action)) {
    return toolIntel(action, roleId, lot, state);
  }
  return emptyIntel();
}

function combineIntelEffects(first: IntelEffect, second: IntelEffect): IntelEffect {
  return {
    note: [first.note, second.note].filter(Boolean).join("；"),
    scanMode: strongerScanMode(first.scanMode, second.scanMode),
    shapeItemIds: mergeIds(first.shapeItemIds, second.shapeItemIds),
    qualityItemIds: mergeIds(first.qualityItemIds, second.qualityItemIds),
    identityItemIds: mergeIds(first.identityItemIds, second.identityItemIds),
    valueHints: mergeTexts(first.valueHints, second.valueHints),
  };
}

function aiVisibleFloor(lot: LotInstance, effect: IntelEffect): number {
  const shapeIds = new Set(effect.shapeItemIds);
  const qualityIds = new Set(effect.qualityItemIds);
  const identityIds = new Set(effect.identityItemIds);
  const cellAverage = lot.referencePrice / Math.max(1, lot.warehouseCols * lot.warehouseRows);
  let value = 0;
  let visibleCells = 0;

  lot.contents.forEach((item) => {
    const cells = item.width * item.height;
    if (identityIds.has(item.id)) {
      value += item.value * 0.92;
      visibleCells += cells;
      return;
    }
    if (qualityIds.has(item.id)) {
      value += item.value * 0.76;
      visibleCells += cells;
      return;
    }
    if (shapeIds.has(item.id)) {
      value += cells * cellAverage * 0.72;
      visibleCells += cells;
    }
  });

  const hiddenCells = Math.max(0, lot.warehouseCols * lot.warehouseRows - visibleCells);
  return priceStep(value + hiddenCells * cellAverage * 0.36);
}

function roleConfidenceBonus(roleId: RoleId): number {
  const bonuses: Partial<Record<RoleId, number>> = {
    ethan: 0.08,
    raven: 0.06,
    isabella: 0.07,
    elsa: 0.08,
    oilman: 0.06,
    victor: 0.1,
    oldman: 0.05,
    sophie: 0.04,
    maria: 0.07,
    wuqiling: 0.08,
  };
  return bonuses[roleId] ?? 0.04;
}

function roleRiskMitigation(roleId: RoleId): number {
  if (roleId === "maria" || roleId === "victor" || roleId === "wuqiling") {
    return 0.16;
  }
  if (roleId === "oldman" || roleId === "isabella") {
    return 0.08;
  }
  return 0.04;
}

function actionConfidenceBonus(action: IntelAction): number {
  if (action === "finalQuality") return 0.24;
  if (["valueRange", "baoguang8", "cultureCraft", "giantCheck"].includes(action)) return 0.16;
  if (["baoguang6", "goldAvgGrid", "lowValueSight", "deepGrid"].includes(action)) return 0.13;
  if (["baoguang4", "avgGrid", "randomCheck"].includes(action)) return 0.09;
  if (action === "trafficMark") return 0.05;
  if (action === "save") return -0.04;
  return 0.02;
}

function actionRiskMitigation(action: IntelAction): number {
  if (action === "lowValueSight") return 0.42;
  if (action === "valueRange" || action === "cultureCraft") return 0.28;
  if (action === "randomCheck" || action === "baoguang8" || action === "finalQuality") return 0.22;
  return 0.08;
}

function actionHeatShift(action: IntelAction): number {
  if (action === "trafficMark") return 0.1;
  return 0;
}

function publicMarketHeat(lot: LotInstance): number {
  if (/很高/.test(lot.visibleHeat)) return 0.1;
  if (/偏高/.test(lot.visibleHeat)) return 0.06;
  if (/偏低/.test(lot.visibleHeat)) return -0.04;
  return 0;
}

function aiIntelSource(player: PlayerState, action: IntelAction, effect: IntelEffect): string {
  const parts = [roleNames[player.roleId], actionLabel(action)];
  if (effect.valueHints.length > 0) {
    parts.push(effect.valueHints[0]);
  }
  return parts.join(" / ");
}

function estimateAiBid(
  player: PlayerState,
  state: GameState,
  lot: LotInstance,
  jammed: boolean,
): number {
  const rng = mulberry32(
    state.seed + state.roundIndex * 101 + player.id.charCodeAt(1) * 37,
  );
  const memory =
    player.aiIntel ??
    buildAiIntelMemory(
      player,
      state,
      lot,
      "save",
      state.seed + state.roundIndex + player.id.charCodeAt(1),
      jammed,
    );
  const riskDiscount = memory.perceivedRisk * (player.style === "aggressive" ? 0.1 : 0.22);
  const uncertaintyTax = (1 - memory.confidence) * (player.style === "aggressive" ? 0.02 : 0.08);
  const jamNoise = jammed ? 0.34 : 0;
  const lateRoundPressure = state.roundIndex >= 4 ? 0.045 : 0;
  const multiplier = currentBidMultiplier(state);
  let floor = 0.58;
  let ceiling = 0.9;
  let ceilingFactor = 1;

  if (player.style === "conservative") {
    floor = 0.5;
    ceiling = 0.78;
    ceilingFactor = 0.92;
  }
  if (player.style === "aggressive") {
    floor = 0.78;
    ceiling = 1.16;
    ceilingFactor = 1.1;
  }
  if (player.style === "valuer") {
    floor = 0.68;
    ceiling = 1.02;
    ceilingFactor = 1.02;
  }
  if (player.style === "bluffer") {
    floor = 0.46;
    ceiling = 1.12;
    ceilingFactor = 1 + rng() * 0.18;
  }
  if (player.style === "sniper") {
    floor = 0.62;
    ceiling = 1.08;
    ceilingFactor = 1.04;
  }

  const resolve = floor + rng() * (ceiling - floor);
  const noisyResolve = resolve + (rng() - 0.5) * jamNoise;
  const maxBid = playerBuyingPower(player);
  const cashGuard = player.cash < lot.referencePrice * 1.2 && player.style !== "aggressive" ? 0.9 : 1;
  const earlyPremiumPenalty =
    multiplier >= 1.8 && player.style === "conservative"
      ? 0.08
      : multiplier >= 1.6 && player.style !== "aggressive"
        ? 0.035
        : 0;
  const stylePremium = (noisyResolve - 0.72) * 0.18 + memory.marketHeat * 0.3;
  const reserveBid = memory.estimateHigh *
    (ceilingFactor + stylePremium + lateRoundPressure - riskDiscount - uncertaintyTax - earlyPremiumPenalty) *
    cashGuard;
  const anchorSupport = memory.bidAnchor *
    (0.98 + memory.confidence * 0.1 + memory.marketHeat * 0.2 - riskDiscount) *
    cashGuard;
  const threshold = currentBidThreshold(state);
  const contestMargin =
    player.style === "aggressive"
      ? 0.88
      : player.style === "bluffer"
        ? 0.9
        : player.style === "valuer" || player.style === "sniper"
          ? 0.94
          : 0.98;
  const willingness = Math.max(reserveBid, anchorSupport);
  const contestedBid =
    threshold > 0 && willingness >= threshold * contestMargin
      ? Math.max(willingness, threshold + aiStepPremium(state, player.id))
      : willingness;

  return Math.max(
    0,
    Math.min(priceStep(contestedBid), maxBid),
  );
}

function aiIntelMessage(
  player: PlayerState,
  action: IntelAction,
  _lot: LotInstance,
  _state: GameState,
  _index: number,
  _memory: AiIntelMemory,
): string {
  if (action === "save") {
    return `${player.name} 跳过道具，直接准备出价。`;
  }
  return `${player.name} 使用了${actionLabel(action)}。`;
}

function bidFeedbackMessages(
  players: PlayerState[],
  bids: Record<string, number>,
  winnerId: string | null,
): string[] {
  const rows = players
    .map((player) => ({ player, bid: bids[player.id] ?? 0 }))
    .sort((a, b) => b.bid - a.bid);
  const bidLine = rows
    .map((entry) => `${entry.player.name}${entry.bid > 0 ? `报 ${money(entry.bid)}` : "观望"}`)
    .join(" / ");
  const winner = winnerId ? players.find((player) => player.id === winnerId) : null;
  return [
    `报价回传：${bidLine}。`,
    winner ? `最高报价来自 ${winner.name}。` : "本档没有人过线。",
  ];
}

function bidTableTalk(
  players: PlayerState[],
  bids: Record<string, number>,
  winnerId: string | null,
  lot: LotInstance,
  state: GameState,
): string[] {
  return players
    .filter((player) => !player.isHuman)
    .map((player, index) => {
      const bid = bids[player.id] ?? 0;
      if (bid <= 0) {
        return `${player.name} 摇头：“${lot.fakeRisk > 0.18 ? "这仓风险没打掉，我不硬接。" : "线没到，等下一档。"}”`;
      }
      const won = player.id === winnerId;
      const tone = won
        ? "够了，开箱见真章。"
        : bid > (bids.p1 ?? 0)
          ? "我压了你一口，但还得看有没有人更狠。"
          : "我跟到这里，利润不能全吐出去。";
      const rng = mulberry32(state.seed + state.roundIndex * 67 + index);
      return `${player.name} 报 ${money(bid)}：“${rng() > 0.5 ? tone : aiBidAside(player, won)}”`;
    })
    .slice(0, 2);
}

function aiBidAside(player: PlayerState, won: boolean): string {
  if (won) {
    return player.style === "aggressive" ? "这口我抢。" : "价格还在我线内。";
  }
  if (player.style === "conservative") {
    return "再高就不舒服了。";
  }
  if (player.style === "valuer") {
    return "价位到了，我不追情绪价。";
  }
  return "先把压力给出去。";
}

function actionLabel(action: IntelAction): string {
  const labels: Record<IntelAction, string> = {
    baoguang4: "宝光4",
    baoguang6: "宝光6",
    baoguang8: "宝光8",
    avgGrid: "四格均价",
    goldAvgGrid: "金均格",
    deepGrid: "仓深道具",
    giantCheck: "巨物鉴定",
    cultureCraft: "工艺鉴赏",
    lowValueSight: "低价值透视",
    valueRange: "价值区间",
    randomCheck: "随机抽检",
    trafficMark: "流量印记",
    finalQuality: "全品质补全",
    save: "跳过",
  };
  return labels[action];
}

function tuneContentForVenue(
  item: LotContent,
  venue: VenueDefinition,
  rng: () => number,
): LotContent {
  if (isCatalogPricedContent(item)) {
    return item;
  }
  const bias = venue.highValueBias;
  const rarity = upgradeRarity(item.rarity, bias, rng);
  const valueMultiplier = 1 + bias * 0.18;
  const tuned: LotContent = {
    ...item,
    rarity,
    value: Math.round(item.value * valueMultiplier),
  };
  if (rarity !== item.rarity || bias > 0) {
    tuned.quality = pickQuality(rarity, Math.floor(rng() * 1000), rng);
  }
  return tuned;
}

function upgradeRarity(
  rarity: LotContent["rarity"],
  bias: number,
  rng: () => number,
): LotContent["rarity"] {
  if (bias <= 0) {
    return rarity;
  }
  const roll = rng();
  if (rarity === "普通" && roll < 0.08 * bias) return "精良";
  if (rarity === "精良" && roll < 0.055 * bias) return "稀有";
  if (rarity === "稀有" && roll < 0.012 * bias) return "史诗";
  return rarity;
}

function generateWarehouseItems(
  template: LotTemplate,
  cols: number,
  rows: number,
  roundIndex: number,
  rng: () => number,
  venue: VenueDefinition,
): WarehouseItem[] {
  const occupied = Array.from({ length: rows }, () => Array(cols).fill(false));
  const items: WarehouseItem[] = [];
  let itemIndex = 0;

  while (true) {
    const empty = firstEmptyCell(occupied, cols, rows);
    if (!empty) {
      return items;
    }

    const candidates = rectangleCandidates(occupied, empty.x, empty.y, cols, rows);
    const sorted = [...candidates].sort((a, b) => b.width * b.height - a.width * a.height);
    const candidatePool = rng() > 0.55 ? sorted.slice(0, Math.max(1, Math.ceil(sorted.length / 2))) : candidates;
    const templateBase = template.contents[itemIndex];
    const fixedRect = contentFixedRectangle(templateBase);
    const fixedRectAvailable =
      fixedRect &&
      candidates.some((candidate) => candidate.width === fixedRect.width && candidate.height === fixedRect.height);
    const rect = fixedRectAvailable
      ? fixedRect
      : candidatePool[Math.floor(rng() * candidatePool.length)];
    markRectangle(occupied, empty.x, empty.y, rect.width, rect.height);

    const base =
      templateBase && (!fixedRect || fixedRectAvailable)
        ? templateBase
        : randomWarehouseContent(template.category, itemIndex, rng, rect);
    const enriched = tuneContentForVenue(
      enrichContent({ ...base }, template.category, itemIndex, rng),
      venue,
      rng,
    );
    const area = rect.width * rect.height;
    const value = generateItemValue(enriched, area, rng);
    items.push({
      ...enriched,
      id: `${template.id}-${roundIndex + 1}-${itemIndex}`,
      x: empty.x,
      y: empty.y,
      width: rect.width,
      height: rect.height,
      value,
    });
    itemIndex += 1;
  }
}

function firstEmptyCell(
  occupied: boolean[][],
  cols: number,
  rows: number,
): { x: number; y: number } | null {
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < cols; x += 1) {
      if (!occupied[y][x]) {
        return { x, y };
      }
    }
  }
  return null;
}

function rectangleCandidates(
  occupied: boolean[][],
  x: number,
  y: number,
  cols: number,
  rows: number,
): Array<{ width: number; height: number }> {
  const candidates: Array<{ width: number; height: number }> = [];
  for (let width = 1; width <= Math.min(3, cols - x); width += 1) {
    for (let height = 1; height <= Math.min(3, rows - y); height += 1) {
      const area = width * height;
      if (area <= 6 && isRectangleFree(occupied, x, y, width, height)) {
        candidates.push({ width, height });
      }
    }
  }
  return candidates.length > 0 ? candidates : [{ width: 1, height: 1 }];
}

function isRectangleFree(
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

function markRectangle(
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

function randomWarehouseContent(
  category: string,
  index: number,
  rng: () => number,
  rect?: { width: number; height: number },
): LotContent {
  const catalogMatches = rect
    ? itemCatalog.filter(
        (item) =>
          item.category === category &&
          item.width === rect.width &&
          item.height === rect.height,
      )
    : [];
  if (catalogMatches.length > 0 && rng() > 0.25) {
    const catalogItem = catalogMatches[(index + Math.floor(rng() * catalogMatches.length)) % catalogMatches.length];
    return catalogItemToLotContent(catalogItem);
  }
  const namesByCategory: Record<string, string[]> = {
    仓库杂货: ["封口纸箱", "旧工具包", "防潮收纳盒", "散件木匣", "标签麻袋"],
    潮玩: ["未拆展示盒", "联名空箱", "小比例摆件", "成套盲盒", "限定立牌"],
    古董: ["木质长盒", "绒布包件", "旧票据夹", "瓷片样本", "手写目录"],
    艺术品: ["画筒", "签名相框", "小型雕塑", "装裱纸袋", "展览册"],
    机械设备: ["配件箱", "金属仪器", "测量工具", "旧零件盘", "维修手册"],
    珠宝: ["丝绒首饰盒", "戒托样本", "银链包", "鉴定卡夹", "散珠袋"],
    老物件: ["旧皮套", "胶片盒", "纪念徽章", "编号纸袋", "木制小箱"],
  };
  const names = namesByCategory[category] ?? namesByCategory["仓库杂货"];
  const rarityRoll = rng();
  const rarity: LotContent["rarity"] =
    rarityRoll > 0.94 ? "史诗" : rarityRoll > 0.76 ? "稀有" : rarityRoll > 0.42 ? "精良" : "普通";
  return {
    name: names[(index + Math.floor(rng() * names.length)) % names.length],
    rarity,
    value: baseValueByRarity(rarity),
  };
}

function generateItemValue(item: LotContent, area: number, rng: () => number): number {
  if (item.referencePrice !== undefined) {
    return priceStep(item.referencePrice);
  }
  const qualityMultiplier: Record<ItemQuality, number> = {
    残损: 0.46,
    普通: 0.82,
    良好: 1,
    精品: 1.32,
    孤品: 1.78,
  };
  const formatMultiplier: Record<ItemFormat, number> = {
    单件: 1,
    套装: 1.28,
    箱装: 0.92,
    票据: 0.86,
    器械: 1.08,
    影像: 1.12,
    饰品: 1.22,
  };
  const variance = 0.72 + rng() * 0.58;
  const areaMultiplier = 0.55 + area * 0.34;
  return priceStep(
    item.value *
      areaMultiplier *
      (qualityMultiplier[item.quality ?? "普通"] ?? 1) *
      (formatMultiplier[item.format ?? "单件"] ?? 1) *
      variance,
  );
}

function isCatalogPricedContent(item: LotContent): boolean {
  return Boolean(item.catalogId || item.referencePrice !== undefined || item.recyclePrice !== undefined);
}

function contentFixedRectangle(item: LotContent | undefined): { width: number; height: number } | null {
  if (!item || item.width === undefined || item.height === undefined) {
    return null;
  }
  const width = Math.max(1, Math.floor(item.width));
  const height = Math.max(1, Math.floor(item.height));
  return width <= 3 && height <= 3 && width * height <= 6 ? { width, height } : null;
}

function baseValueByRarity(rarity: LotContent["rarity"]): number {
  const values: Record<LotContent["rarity"], number> = {
    普通: 260,
    精良: 820,
    稀有: 2300,
    史诗: 6200,
  };
  return values[rarity];
}

interface IntelEffect {
  note: string;
  scanMode: WarehouseScanMode;
  shapeItemIds: string[];
  qualityItemIds: string[];
  identityItemIds: string[];
  valueHints: string[];
}

function emptyIntel(note = ""): IntelEffect {
  return {
    note,
    scanMode: "covered",
    shapeItemIds: [],
    qualityItemIds: [],
    identityItemIds: [],
    valueHints: [],
  };
}

function rolePassiveIntel(
  roleId: RoleId,
  lot: LotInstance,
  state: GameState,
): IntelEffect {
  const round = state.roundIndex + 1;
  const ranked = rankedItems(lot);
  const highestRarity = Math.max(...lot.contents.map((item) => rarityRank(item.rarity)));
  const highestRarityItems = lot.contents.filter((item) => rarityRank(item.rarity) === highestRarity);
  const culturalItems = lot.contents.filter((item) => isCulturalItem(lot, item));

  if (roleId === "ethan") {
    const count = round >= 5 ? lot.contents.length : Math.min(lot.contents.length, 5 + state.roundIndex * 2);
    const items = seededItems(lot.contents, state.seed + round * 19, count);
    return {
      ...emptyIntel(`伊森被动：预判 ${count} 个藏品轮廓；第 5 轮起全场轮廓。`),
      shapeItemIds: itemIds(items),
      valueHints: [`伊森仓深估算：${valueRangeText(lot.trueValue * 0.68, lot.trueValue * 1.08)}`],
    };
  }

  if (roleId === "raven") {
    if (round >= 5) {
      return {
        ...emptyIntel("拉文被动：第 5 轮终局启动，全场品质透视。"),
        scanMode: "quality",
        qualityItemIds: itemIds(lot.contents),
        valueHints: [`拉文终局估值：${valueRangeText(lot.trueValue * 0.78, lot.trueValue * 1.12)}`],
      };
    }
    return {
      ...emptyIntel(`拉文被动：终局能力蓄势中，还差 ${5 - round} 轮解锁全品质。`),
      valueHints: ["拉文：前期建议控现金，等第 5 轮信息碾压。"],
    };
  }

  if (roleId === "isabella") {
    return {
      ...emptyIntel(`伊莎贝拉被动：本仓最高稀有度为 ${highestRarityItems[0]?.rarity ?? "未知"}，已标出对应藏品。`),
      shapeItemIds: itemIds(highestRarityItems),
      qualityItemIds: itemIds(highestRarityItems),
      valueHints: [`最高稀有度候选：${highestRarityItems.length} 件`],
    };
  }

  if (roleId === "elsa") {
    if (round >= 4) {
      return {
        ...emptyIntel("艾莎被动：第 4 轮信息拉满，全场品质和估值强化。"),
        scanMode: "quality",
        qualityItemIds: itemIds(lot.contents),
        valueHints: [`艾莎强化估值：${valueRangeText(lot.trueValue * 0.8, lot.trueValue * 1.1)}`],
      };
    }
    const items = ranked.slice(0, Math.min(3, ranked.length));
    return {
      ...emptyIntel(`艾莎被动：扫描预热，先标出 ${items.length} 个高候选品质。`),
      shapeItemIds: itemIds(items),
      qualityItemIds: itemIds(items),
      valueHints: [`艾莎预估：第 4 轮起完整强化`],
    };
  }

  if (roleId === "oilman") {
    return {
      ...emptyIntel("石油哥被动：获得按格数和件数拆开的均价信息。"),
      valueHints: [averageGridHint(lot), itemAverageHint(lot)],
    };
  }

  if (roleId === "victor") {
    const items = ranked.slice(0, Math.min(3, ranked.length));
    return {
      ...emptyIntel("维克托被动：价值洞察锁定高价值区间。"),
      shapeItemIds: itemIds(items),
      qualityItemIds: itemIds(items.slice(0, 2)),
      valueHints: [`高价值区间：${valueRangeText(itemsValue(items) * 0.72, itemsValue(items) * 1.05)}`],
    };
  }

  if (roleId === "oldman") {
    const purple = lot.contents.filter((item) => item.quality === "精品").length;
    const gold = lot.contents.filter((item) => item.quality === "孤品").length;
    return {
      ...emptyIntel(`老头被动：开局报数，精品 ${purple} 件，孤品 ${gold} 件。`),
      valueHints: [`紫/金件数：${purple}/${gold}`],
    };
  }

  if (roleId === "sophie") {
    const count = Math.min(lot.contents.length, 5 + state.roundIndex * 2);
    const items = seededItems(lot.contents, state.seed + round * 31, count);
    return {
      ...emptyIntel(`索菲被动：显示 ${count} 件随机品质，每轮再多 2 件。`),
      shapeItemIds: itemIds(items),
      qualityItemIds: itemIds(items),
      valueHints: [`流量猎手：随机品质样本 ${count}/${lot.contents.length}`],
    };
  }

  if (roleId === "maria") {
    const lowItems = lot.contents.filter((item) =>
      ["残损", "普通", "良好"].includes(item.quality ?? "普通"),
    );
    return {
      ...emptyIntel("玛利亚被动：低价值透视，白/绿/蓝品质分布和总值已记录。"),
      shapeItemIds: itemIds(lowItems),
      qualityItemIds: itemIds(lowItems),
      valueHints: [lowValueHint(lowItems)],
    };
  }

  const target = culturalItems.length > 0 ? culturalItems : ranked.slice(0, 2);
  return {
    ...emptyIntel("吴启灵被动：工艺鉴赏锁定文化收藏品高价区。"),
    shapeItemIds: itemIds(target),
    qualityItemIds: itemIds(target),
    identityItemIds: itemIds(target.slice(0, 2)),
    valueHints: [`文化品高价区：${valueRangeText(itemsValue(target) * 0.82, itemsValue(target) * 1.16)}`],
  };
}

function toolIntel(
  action: ToolId,
  roleId: RoleId,
  lot: LotInstance,
  state: GameState,
): IntelEffect {
  const ranked = rankedItems(lot);
  const qualityCount = action === "baoguang4" ? 4 : action === "baoguang6" ? 6 : 8;
  if (action === "baoguang4" || action === "baoguang6" || action === "baoguang8") {
    const items = ranked.slice(0, Math.min(qualityCount, ranked.length));
    return {
      ...emptyIntel(`${actionLabel(action)}：补全 ${items.length} 个高候选藏品品质。`),
      shapeItemIds: itemIds(items),
      qualityItemIds: itemIds(items),
      valueHints: [`宝光候选价值：${valueRangeText(itemsValue(items) * 0.68, itemsValue(items) * 1.14)}`],
    };
  }
  if (action === "avgGrid") {
    return {
      ...emptyIntel(`四格均价：${averageGridHint(lot)}。`),
      valueHints: [averageGridHint(lot)],
    };
  }
  if (action === "goldAvgGrid") {
    return {
      ...emptyIntel(`金均格：${goldGridHint(lot)}。`),
      valueHints: [goldGridHint(lot), itemAverageHint(lot)],
    };
  }
  if (action === "deepGrid") {
    return {
      ...emptyIntel("仓深道具：全场轮廓已显露。"),
      scanMode: "size",
      shapeItemIds: itemIds(lot.contents),
      valueHints: [`仓深：${lot.warehouseCols}x${lot.warehouseRows}，${lot.warehouseCols * lot.warehouseRows} 格`],
    };
  }
  if (action === "giantCheck") {
    const maxArea = Math.max(...lot.contents.map((item) => item.width * item.height));
    const items = ranked.filter((item) => item.width * item.height === maxArea || item.value >= ranked[0].value * 0.72);
    return {
      ...emptyIntel("巨物鉴定：高价值大件已锁定。"),
      shapeItemIds: itemIds(items),
      qualityItemIds: itemIds(items),
      identityItemIds: itemIds(items.slice(0, 2)),
      valueHints: [`巨物价值段：${valueRangeText(itemsValue(items) * 0.72, itemsValue(items) * 1.16)}`],
    };
  }
  if (action === "cultureCraft") {
    const cultural = lot.contents.filter((item) => isCulturalItem(lot, item));
    const items = cultural.length > 0 ? cultural : ranked.slice(0, 2);
    return {
      ...emptyIntel("工艺鉴赏道具：文化收藏品品质和本体强化。"),
      shapeItemIds: itemIds(items),
      qualityItemIds: itemIds(items),
      identityItemIds: itemIds(items),
      valueHints: [`工艺价值段：${valueRangeText(itemsValue(items) * 0.78, itemsValue(items) * 1.18)}`],
    };
  }
  if (action === "lowValueSight") {
    const lowItems = lot.contents.filter((item) =>
      ["残损", "普通", "良好"].includes(item.quality ?? "普通"),
    );
    return {
      ...emptyIntel("低价值透视：白/绿/蓝品质分布和低价总值已显露。"),
      shapeItemIds: itemIds(lowItems),
      qualityItemIds: itemIds(lowItems),
      valueHints: [lowValueHint(lowItems)],
    };
  }
  if (action === "valueRange") {
    const items = ranked.slice(0, Math.min(roleId === "victor" ? 4 : 3, ranked.length));
    return {
      ...emptyIntel("价值区间：高价值区间已锁定。"),
      shapeItemIds: itemIds(items),
      qualityItemIds: itemIds(items),
      valueHints: [`高价值区间：${valueRangeText(itemsValue(items) * 0.72, itemsValue(items) * 1.12)}`],
    };
  }
  if (action === "randomCheck") {
    const items = seededItems(lot.contents, state.seed + state.roundIndex * 83, Math.min(5, lot.contents.length));
    return {
      ...emptyIntel("随机抽检：额外样本已揭示。"),
      shapeItemIds: itemIds(items),
      qualityItemIds: itemIds(items.slice(0, 3)),
      identityItemIds: itemIds(items.slice(0, 1)),
      valueHints: [`抽检样本：${items.length} 件`],
    };
  }
  if (action === "trafficMark") {
    const items = seededItems(ranked, state.seed + state.roundIndex * 89, Math.min(4, ranked.length));
    return {
      ...emptyIntel("流量印记：制造题材热度并补一组品质样本。"),
      shapeItemIds: itemIds(items),
      qualityItemIds: itemIds(items),
      valueHints: [`热度题材：${lot.tags[0] ?? lot.category}`],
    };
  }
  return {
    ...emptyIntel("全品质补全：全场品质已显露。"),
    scanMode: "quality",
    qualityItemIds: itemIds(lot.contents),
    valueHints: [`终局补全估值：${valueRangeText(lot.trueValue * 0.8, lot.trueValue * 1.1)}`],
  };
}

function applyIntelEffect(state: GameState, effect: IntelEffect, prependNote: boolean): GameState {
  const note = effect.note ? [effect.note] : [];
  return {
    ...state,
    warehouseScanMode: strongerScanMode(state.warehouseScanMode, effect.scanMode),
    revealedShapeItemIds: mergeIds(state.revealedShapeItemIds, effect.shapeItemIds),
    revealedQualityItemIds: mergeIds(state.revealedQualityItemIds, effect.qualityItemIds),
    revealedIdentityItemIds: mergeIds(state.revealedIdentityItemIds, effect.identityItemIds),
    valueHints: mergeTexts(state.valueHints, effect.valueHints),
    notes: prependNote ? [...note, ...state.notes].slice(0, 12) : state.notes,
  };
}

function isToolAction(action: IntelAction): action is ToolId {
  return [
    "baoguang4",
    "baoguang6",
    "baoguang8",
    "avgGrid",
    "goldAvgGrid",
    "deepGrid",
    "giantCheck",
    "cultureCraft",
    "lowValueSight",
    "valueRange",
    "randomCheck",
    "trafficMark",
    "finalQuality",
  ].includes(action);
}

function strongerScanMode(
  current: WarehouseScanMode,
  next: WarehouseScanMode,
): WarehouseScanMode {
  const rank: Record<WarehouseScanMode, number> = {
    covered: 0,
    size: 1,
    quality: 2,
    identity: 3,
    full: 4,
  };
  return rank[next] > rank[current] ? next : current;
}

function mergeIds(current: string[], next: string[]): string[] {
  return [...new Set([...current, ...next])];
}

function mergeTexts(current: string[], next: string[]): string[] {
  return [...new Set([...next, ...current])].filter(Boolean).slice(0, 5);
}

function itemIds(items: WarehouseItem[]): string[] {
  return items.map((item) => item.id);
}

function rankedItems(lot: LotInstance): WarehouseItem[] {
  return [...lot.contents].sort(
    (a, b) =>
      b.value - a.value ||
      rarityRank(b.rarity) - rarityRank(a.rarity) ||
      b.width * b.height - a.width * a.height,
  );
}

function seededItems(items: WarehouseItem[], seed: number, count: number): WarehouseItem[] {
  const rng = mulberry32(seed);
  return [...items]
    .map((item) => ({ item, sort: rng() }))
    .sort((a, b) => a.sort - b.sort)
    .slice(0, count)
    .map(({ item }) => item);
}

function rarityRank(rarity: LotContent["rarity"]): number {
  const ranks: Record<LotContent["rarity"], number> = {
    普通: 1,
    精良: 2,
    稀有: 3,
    史诗: 4,
  };
  return ranks[rarity];
}

function itemsValue(items: WarehouseItem[]): number {
  return items.reduce((sum, item) => sum + item.value, 0);
}

function valueRangeText(low: number, high: number): string {
  return `${money(priceStep(low))} - ${money(priceStep(high))}`;
}

function averageGridHint(lot: LotInstance): string {
  const cells = Math.max(1, lot.warehouseCols * lot.warehouseRows);
  return `均格 ${money(priceStep(lot.trueValue / cells))}/格`;
}

function itemAverageHint(lot: LotInstance): string {
  return `均件 ${money(priceStep(lot.trueValue / Math.max(1, lot.contents.length)))}/件`;
}

function goldGridHint(lot: LotInstance): string {
  const goldItems = lot.contents.filter((item) => ["精品", "孤品"].includes(item.quality ?? "普通"));
  if (goldItems.length === 0) {
    return "金均格：未探到精品/孤品";
  }
  const cells = goldItems.reduce((sum, item) => sum + item.width * item.height, 0);
  return `金均格 ${money(priceStep(itemsValue(goldItems) / Math.max(1, cells)))}/格`;
}

function lowValueHint(items: WarehouseItem[]): string {
  if (items.length === 0) {
    return "白/绿/蓝总值：未探到";
  }
  const distribution = items.reduce<Record<string, number>>((map, item) => {
    const quality = item.quality ?? "普通";
    map[quality] = (map[quality] ?? 0) + 1;
    return map;
  }, {});
  const text = Object.entries(distribution)
    .map(([quality, count]) => `${quality}${count}`)
    .join(" / ");
  return `白/绿/蓝总值 ${money(itemsValue(items))}，${text}`;
}

function isCulturalItem(lot: LotInstance, item: WarehouseItem): boolean {
  return (
    /古董|字画|文房|书房|珠宝|票据|影像/.test(lot.category) ||
    /砚|票据|水彩|底片|照片|怀表|胸针|鉴定|手稿|海报|通行牌/.test(item.name) ||
    item.format === "票据" ||
    item.format === "影像" ||
    item.format === "饰品"
  );
}

function tradeScore(item: LotContent): number {
  const formatScore: Record<string, number> = {
    套装: 0.34,
    饰品: 0.31,
    影像: 0.28,
    器械: 0.24,
    票据: 0.22,
    箱装: 0.18,
    单件: 0.16,
  };
  const qualityScore: Record<string, number> = {
    孤品: 0.18,
    精品: 0.14,
    良好: 0.1,
    普通: 0.04,
    残损: -0.03,
  };
  return (
    (formatScore[item.format ?? "单件"] ?? 0.16) +
    (qualityScore[item.quality ?? "普通"] ?? 0.04)
  );
}

function makeRumor(lot: LotInstance, seed: number): string {
  const rng = mulberry32(seed);
  const options = [
    `有人说这批${lot.category}最近成交价在上冲`,
    `据称里面有一件能凑套装的关键物`,
    `仓库管理员提到买家上周已经来踩过点`,
    `有行家怀疑最显眼的东西其实是诱饵`,
    `传闻上一任货主急着脱手，不一定干净`,
  ];
  return options[Math.floor(rng() * options.length)];
}

function enrichContent(
  item: LotContent,
  category: string,
  index: number,
  rng: () => number,
): LotContent {
  return {
    ...item,
    quality: item.quality ?? pickQuality(item.rarity, index, rng),
    format: item.format ?? inferFormat(item.name, category),
  };
}

function pickQuality(
  rarity: LotContent["rarity"],
  index: number,
  rng: () => number,
): ItemQuality {
  const pools: Record<LotContent["rarity"], ItemQuality[]> = {
    普通: ["残损", "普通", "普通"],
    精良: ["普通", "良好", "良好"],
    稀有: ["良好", "精品", "精品"],
    史诗: ["精品", "精品", "孤品"],
  };
  const pool = pools[rarity];
  return pool[(index + Math.floor(rng() * pool.length)) % pool.length];
}

function inferFormat(name: string, category: string): ItemFormat {
  if (/套|六件|系列/.test(name)) return "套装";
  if (/箱|柜|货架/.test(name)) return "箱装";
  if (/票据|卡|海报|牌|编号/.test(name)) return "票据";
  if (/相机|主机|工具|机芯|设备|键盘|扳手|千分尺/.test(name)) return "器械";
  if (/照片|底片|胶卷|手稿|水彩/.test(name)) return "影像";
  if (/胸针|项链|珠宝|首饰/.test(name) || category === "珠宝") return "饰品";
  return "单件";
}

function aiStepPremium(state: GameState, playerId: string): number {
  const rng = mulberry32(state.seed + state.roundIndex * 131 + playerId.charCodeAt(1));
  return 100 + Math.floor(rng() * 12) * 100;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * clamp(t, 0, 1);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function priceStep(value: number): number {
  return Math.max(100, Math.round(value / 100) * 100);
}

function pick<T>(items: T[], seed: number): T {
  const rng = mulberry32(seed);
  return items[Math.floor(rng() * items.length)];
}

function mulberry32(seed: number): () => number {
  let value = seed;
  return () => {
    value |= 0;
    value = (value + 0x6d2b79f5) | 0;
    let next = Math.imul(value ^ (value >>> 15), 1 | value);
    next = (next + Math.imul(next ^ (next >>> 7), 61 | next)) ^ next;
    return ((next ^ (next >>> 14)) >>> 0) / 4294967296;
  };
}

export { AUCTION_MULTIPLIERS, CREDIT_LIMIT, STARTING_CASH, VENUES, roleNames };
