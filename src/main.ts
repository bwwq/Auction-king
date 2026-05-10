import "./styles.css";
import { intelTools, lotTemplates, roles } from "./data/content";
import { catalogItemToLotContent, itemCatalog } from "./data/itemCatalog";
import {
  AUCTION_MULTIPLIERS,
  CREDIT_LIMIT,
  VENUES,
  createMatchWithMode,
  createSetupState,
  currentBidThreshold,
  currentBidMultiplier,
  humanPlayer,
  isFinalBidStep,
  money,
  nextRound,
  performIntelAction,
  playerNetWorth,
  remainingCredit,
  roleNames,
  selectAuctionMode,
  selectRole,
  selectVenue,
  sortedPlayers,
  submitBid,
} from "./domain/game";
import type {
  AuctionMode,
  AuctionRecord,
  BidSnapshot,
  CraftRecipe,
  GameState,
  ItemFormat,
  ItemQuality,
  IntelAction,
  LotContent,
  MatchClaimResult,
  MetaInventoryItem,
  PlayerState,
  PlayerProfile,
  RoleId,
  ToolId,
  TradeOrder,
  VenueDefinition,
  VenueId,
  WarehouseItem,
} from "./domain/types";
import { StubMetaGameService, type MetaGameService } from "./services/meta";
import { LocalOnlineGateway, type RoomSummary } from "./services/online";

const app = document.querySelector<HTMLDivElement>("#app")!;
if (!app) {
  throw new Error("Missing #app element.");
}

const metaService: MetaGameService = new StubMetaGameService();
const onlineGateway = new LocalOnlineGateway();
const LOADOUT_MIN = 1;
const LOADOUT_MAX = 5;
const DEFAULT_LOADOUT_ORDER: ToolId[] = [
  "baoguang4",
  "avgGrid",
  "deepGrid",
  "lowValueSight",
  "valueRange",
];
const MARKET_REFERENCE_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;

let state: GameState = createSetupState();
let profile: PlayerProfile | null = null;
let venues = VENUES;
let inventory: MetaInventoryItem[] = [];
let tradeOrders: TradeOrder[] = [];
let recipes: CraftRecipe[] = [];
let rooms: RoomSummary[] = [];
let lobbyTab: "profile" | "inventory" | "market" | "craft" | "online" = "profile";
let lobbyNotice = "";
let claimedMatchIds = new Set<string>();
let autoClaimingMatchId: string | null = null;
let selectedLoadoutToolIds: ToolId[] = [];
let loadoutTouched = false;
let matchToolLoadout: ToolId[] = [];
let matchInitialToolCount = 0;
let actionPanel: "main" | "bid" | "tool" = "main";
let inspectedItemId: string | null = null;
let revealState: {
  key: string;
  visibleCount: number;
  activeIndex: number;
  skipped: boolean;
  timer: number | null;
} = {
  key: "",
  visibleCount: 0,
  activeIndex: -1,
  skipped: false,
  timer: null,
};
let audioContext: AudioContext | null = null;

bootstrap();

async function bootstrap(): Promise<void> {
  await refreshMeta();
  render();
}

async function refreshMeta(): Promise<void> {
  profile = await metaService.getProfile("local-player");
  venues = await metaService.getVenues(profile);
  inventory = await metaService.getInventory(profile.id);
  tradeOrders = await metaService.listTradeOrders();
  recipes = await metaService.getCraftRecipes();
  rooms = await onlineGateway.listRooms();
  if (state.phase === "setup" && !venueIsPlayable(state.selectedVenueId)) {
    state = selectVenue(state, "rookie");
  }
  if (state.phase === "setup") {
    normalizeSelectedLoadout();
  }
}

function render(): void {
  if (state.phase === "setup") {
    renderSetup();
    return;
  }
  if (state.phase === "finished") {
    renderFinished();
    return;
  }
  renderMatch();
}

function renderSetup(): void {
  const selectedVenue = venues.find((venue) => venue.id === state.selectedVenueId);
  const loadout = loadoutValidation(state.selectedVenueId);
  const startIssue = selectedVenue ? startBlockReason(selectedVenue.id, loadout) : "场次不存在。";
  const canStart = selectedVenue ? startIssue === "" : false;
  app.innerHTML = `
    <div class="app">
      ${topbar("暗标拍卖场", profile ? `${profile.nickname} · 资产 ${money(profile.assetValue)} · 现金 ${money(profile.cash)}` : "本地局外系统加载中")}
      <main class="shell setup-grid">
        <section class="panel">
          <div class="panel-title">
            <div>
              <h2>选择角色</h2>
              <p class="muted tiny">普通场一仓一结算；八仓练习是单独模式，不要求局外资产。每场只能带 1-5 个道具。</p>
            </div>
            <button class="primary-button" id="start-game" ${canStart ? "" : "disabled"}>开始拍卖</button>
          </div>
          ${startIssue ? `<div class="notice compact-notice">${startIssue}</div>` : ""}
          <div class="mode-grid">
            ${modeCard("ranked", "暗价场", "暗标提交后统一回传报价，结算更看排名和压线。")}
            ${modeCard("open", "明价场", "成交后显示所有人的出价金额，复盘更直接。")}
          </div>
          <div class="venue-grid">
            ${venues.map((venue) => venueCard(venue.id)).join("")}
          </div>
          <div class="role-grid">
            ${roles.map((role) => roleCard(role.id)).join("")}
          </div>
        </section>
        <aside class="panel">
          ${renderLobbyPanel()}
        </aside>
      </main>
    </div>
  `;

  document.querySelectorAll<HTMLElement>("[data-role-id]").forEach((node) => {
    node.addEventListener("click", () => {
      state = selectRole(state, node.dataset.roleId as RoleId);
      render();
    });
  });
  document.querySelectorAll<HTMLElement>("[data-mode]").forEach((node) => {
    node.addEventListener("click", () => {
      state = selectAuctionMode(state, node.dataset.mode as AuctionMode);
      render();
    });
  });
  document.querySelectorAll<HTMLElement>("[data-venue-id]").forEach((node) => {
    node.addEventListener("click", () => {
      const venueId = node.dataset.venueId as VenueId;
      if (!venueIsPlayable(venueId)) {
        const venue = venues.find((item) => item.id === venueId);
        lobbyNotice = `${venue?.name ?? "该场次"}需要资产 ${money(venue?.minCash ?? 0)}。`;
        render();
        return;
      }
      lobbyNotice = "";
      state = selectVenue(state, venueId);
      normalizeSelectedLoadout();
      render();
    });
  });
  document.querySelector<HTMLButtonElement>("#start-game")?.addEventListener("click", async () => {
    const venueId = state.selectedVenueId;
    if (!profile || !venueIsPlayable(venueId)) {
      lobbyNotice = "资产不足，先在入门场或交易行处理库存。";
      render();
      return;
    }
    const selectedVenue = venues.find((venue) => venue.id === venueId);
    const stakeIssue = selectedVenue ? tableStakeBlockReason(selectedVenue) : "场次不存在。";
    if (stakeIssue) {
      lobbyNotice = stakeIssue;
      render();
      return;
    }
    if (warehouseBlocksVenue(venueId)) {
      lobbyNotice = warehouseBlockMessage();
      lobbyTab = "inventory";
      render();
      return;
    }
    const nextLoadout = loadoutValidation(venueId);
    if (!nextLoadout.ok) {
      lobbyNotice = nextLoadout.message;
      render();
      return;
    }
    const entered = await metaService.enterVenue(venueId, profile.id);
    if (!entered.ok) {
      lobbyNotice = entered.message;
      await refreshMeta();
      render();
      return;
    }
    lobbyNotice = entered.message;
    await refreshMeta();
    matchToolLoadout = [...selectedLoadoutToolIds];
    matchInitialToolCount = matchToolLoadout.length;
    state = createMatchWithMode(
      state.selectedRoleId,
      state.selectedAuctionMode,
      venueId,
      selectedVenue?.matchFormat === "eight-run" ? 0 : profile.debt,
    );
    actionPanel = "main";
    inspectedItemId = null;
    render();
  });
  bindLobbyEvents();
}

function renderLobbyPanel(): string {
  return `
    <div class="lobby-tabs">
      ${lobbyTabButton("profile", "档案")}
      ${lobbyTabButton("inventory", "仓库")}
      ${lobbyTabButton("market", "交易行")}
      ${lobbyTabButton("craft", "合成")}
      ${lobbyTabButton("online", "联机")}
    </div>
    ${lobbyNotice ? `<div class="notice">${lobbyNotice}</div>` : ""}
    <div class="lobby-panel">
      ${lobbyTab === "profile" ? renderProfilePanel() : ""}
      ${lobbyTab === "inventory" ? renderInventoryPanel() : ""}
      ${lobbyTab === "market" ? renderMarketPanel() : ""}
      ${lobbyTab === "craft" ? renderCraftPanel() : ""}
      ${lobbyTab === "online" ? renderOnlinePanel() : ""}
    </div>
  `;
}

function lobbyTabButton(tab: typeof lobbyTab, label: string): string {
  return `<button class="tab-button ${lobbyTab === tab ? "active" : ""}" data-lobby-tab="${tab}" type="button">${label}</button>`;
}

function renderProfilePanel(): string {
  const currentProfile = profile;
  if (!currentProfile) {
    return `<p class="muted">读取档案中。</p>`;
  }
  const nextVenue = venues
    .filter((venue) => venue.matchFormat === "single" && venue.minCash > currentProfile.assetValue)
    .sort((a, b) => a.minCash - b.minCash)[0];
  const toolSummary = intelTools
    .map((tool) => {
      const count = toolCount(tool.id);
      return `<div class="kv"><span>${tool.name}<br /><span class="tiny muted">${tool.category}</span></span><strong>x${count}</strong></div>`;
    })
    .join("");
  return `
    <div class="stack">
      <div class="panel-title">
        <h3>买家档案</h3>
        <span class="tag">本地保存</span>
      </div>
      <div class="profile-meters">
        <div class="meter-cell"><span>局外现金</span><strong>${money(currentProfile.cash)}</strong></div>
        <div class="meter-cell"><span>总资产</span><strong>${money(currentProfile.assetValue)}</strong></div>
        <div class="meter-cell"><span>债务</span><strong>${money(currentProfile.debt)}</strong></div>
        <div class="meter-cell"><span>声望</span><strong>${currentProfile.reputation}</strong></div>
        <div class="meter-cell"><span>仓库 Lv.${currentProfile.warehouse.level}</span><strong>${currentProfile.warehouse.usedCells}/${currentProfile.warehouse.capacityCells}</strong><small>${currentProfile.warehouse.cols}x${currentProfile.warehouse.rows} 格</small></div>
        <div class="meter-cell"><span>溢出区</span><strong>${currentProfile.warehouse.overflowItemCount} 件</strong><small>${currentProfile.warehouse.overflowCells > 0 ? `${currentProfile.warehouse.overflowCells} 格待清理` : "可以继续拍卖"}</small></div>
      </div>
      <div class="kv-list">
        <div class="kv"><span>已开放场次</span><strong>${venues.filter((venue) => venue.status === "available").length}/${venues.length}</strong></div>
        <div class="kv"><span>下一场次</span><strong>${nextVenue ? `${nextVenue.name} ${money(nextVenue.minCash)}` : "全部开放"}</strong></div>
      </div>
      ${renderLoadoutPanel()}
      <button class="ghost-button" data-reset-profile="true" type="button">重置本地档案</button>
      <div class="panel-title compact-title">
        <h3>道具库存</h3>
        <span class="tiny muted">携带后每回合可用</span>
      </div>
      <div class="tool-stock">${toolSummary}</div>
    </div>
  `;
}

function renderLoadoutPanel(): string {
  const validation = loadoutValidation(state.selectedVenueId);
  const selectedCount = selectedLoadoutToolIds.length;
  const practice = state.selectedVenueId === "practice-eight";
  return `
    <section class="loadout-panel">
      <div class="panel-title compact-title">
        <h3>出战道具</h3>
        <span class="tag ${validation.ok ? "" : "warn"}">${selectedCount}/${LOADOUT_MAX}</span>
      </div>
      <p class="tiny muted">每场只能带 ${LOADOUT_MIN}-${LOADOUT_MAX} 个道具；角色技能自动发动，不占携带栏。${practice ? "练习场由系统配给。" : "普通场只校验库存，局内不按次消耗。"}每回合最多使用 1 个。</p>
      <div class="loadout-slots">
        ${
          selectedLoadoutToolIds.length === 0
            ? `<span class="empty-slot">未携带</span>`
            : selectedLoadoutToolIds
                .map((toolId, index) => {
                  const tool = intelTools.find((item) => item.id === toolId);
                  return `<button class="loadout-chip" data-loadout-remove-index="${index}" type="button">${tool?.name ?? toolId}</button>`;
                })
                .join("")
        }
      </div>
      <div class="loadout-list">
        ${intelTools
          .map((tool) => {
            const stock = availableToolCopies(tool.id, state.selectedVenueId);
            const carried = selectedToolCount(tool.id);
            const canAdd = selectedCount < LOADOUT_MAX && carried < stock;
            return `
              <div class="loadout-row">
                <div>
                  <strong>${tool.name}</strong>
                  <span>${tool.category} · ${practice ? "练习配给" : `库存 x${stock}`} · 已带 x${carried}</span>
                </div>
                <div class="loadout-actions">
                  <button class="ghost-button" data-loadout-remove="${tool.id}" type="button" ${carried > 0 ? "" : "disabled"}>卸下</button>
                  <button class="primary-button" data-loadout-add="${tool.id}" type="button" ${canAdd ? "" : "disabled"}>带上</button>
                </div>
              </div>
            `;
          })
          .join("")}
      </div>
      ${validation.ok ? "" : `<div class="notice compact-notice">${validation.message}</div>`}
    </section>
  `;
}

function renderInventoryPanel(): string {
  const visible = inventory.filter((item) => item.amount > 0);
  const warehouse = profile?.warehouse;
  const lootItems = visible.filter((item) => item.kind === "loot");
  const placedLoot = lootItems.filter(
    (item) => !item.listed && !item.overflow && item.warehouseX !== undefined && item.warehouseY !== undefined,
  );
  const overflowLoot = lootItems.filter((item) => !item.listed && item.overflow);
  const listedLoot = lootItems.filter((item) => item.listed);
  const otherItems = visible.filter((item) => item.kind !== "loot");
  return `
    <div class="panel-title">
      <h3>我的仓库</h3>
      <span class="tag ${warehouse && warehouse.overflowItemCount > 0 ? "danger" : ""}">${warehouse ? `Lv.${warehouse.level} ${warehouse.usedCells}/${warehouse.capacityCells}` : "读取中"}</span>
    </div>
    ${
      warehouse
        ? `
          <div class="storage-panel">
            <div class="storage-head">
              <div>
                <strong>${warehouse.cols}x${warehouse.rows} 玩家仓库</strong>
                <span>${warehouse.overflowItemCount > 0 ? `溢出 ${warehouse.overflowItemCount} 件，清理前不能继续普通拍卖` : "拍下的藏品会自动摆入这里"}</span>
              </div>
              <button class="primary-button" data-upgrade-warehouse="true" type="button" ${warehouse.upgradeCost === null ? "disabled" : ""}>${warehouse.upgradeCost === null ? "已满级" : `升级 ${money(warehouse.upgradeCost)}`}</button>
            </div>
            ${renderPlayerWarehouseGrid(warehouse, placedLoot)}
          </div>
        `
        : `<div class="empty-state">读取仓库中。</div>`
    }
    ${
      overflowLoot.length > 0
        ? `
          <div class="overflow-box">
            <div class="panel-title compact-title">
              <h3>溢出区</h3>
              <span class="tag danger">${overflowLoot.length} 件</span>
            </div>
            <p class="tiny muted">这些藏品没有摆进仓库格子。出售、上架交易行，或升级仓库后会自动重新整理。</p>
            <div class="inventory-list">${overflowLoot.map((item) => inventoryRow(item)).join("")}</div>
          </div>
        `
        : ""
    }
    <div class="panel-title compact-title">
      <h3>藏品明细</h3>
      <span class="tag">${lootItems.length} 件${listedLoot.length > 0 ? ` · 上架 ${listedLoot.length}` : ""}</span>
    </div>
    <div class="inventory-list">
      ${
        lootItems.length === 0
          ? `<div class="empty-state">仓库是空的，先去拍一仓。</div>`
          : lootItems.map((item) => inventoryRow(item)).join("")
      }
    </div>
    <div class="panel-title compact-title">
      <h3>道具与材料</h3>
      <span class="tag">${otherItems.length} 类</span>
    </div>
    <div class="inventory-list">
      ${
        otherItems.length === 0
          ? `<div class="empty-state">没有额外道具或材料。</div>`
          : otherItems.map((item) => inventoryRow(item)).join("")
      }
    </div>
  `;
}

function inventoryRow(item: MetaInventoryItem): string {
  const listed = item.listed ? `<span class="tag warn">已上架</span>` : "";
  const overflow = item.kind === "loot" && item.overflow ? `<span class="tag danger">溢出</span>` : "";
  const storage = item.kind === "loot" && !item.listed
    ? item.overflow
      ? "溢出区"
      : item.warehouseX !== undefined && item.warehouseY !== undefined
        ? `仓位 ${item.warehouseX + 1},${item.warehouseY + 1} · ${sanitizeItemSize(item.width)}x${sanitizeItemSize(item.height)}`
        : "待整理"
    : "";
  const price = suggestedListPrice(item);
  const marketReference = item.kind === "loot"
    ? marketReferencePrice(
        {
          name: item.name,
          category: item.category,
          quality: item.quality,
          format: item.format,
          width: item.width,
          height: item.height,
        },
        item.referencePrice ?? item.value,
      )
    : null;
  return `
    <article class="inventory-row ${item.listed ? "listed" : ""}">
      ${item.kind === "loot" ? renderItemThumb(item.imageUrl, item.format, item.name) : ""}
      <div>
        <strong>${item.name}</strong>
        <p class="tiny muted">${kindLabel(item.kind)} · ${item.category}${item.quality ? ` · ${item.quality}` : ""}${item.format ? ` · ${item.format}` : ""}${storage ? ` · ${storage}` : ""}${item.source ? ` · ${item.source}` : ""}</p>
        <div class="tag-row compact-tags">
          <span class="tag">x${item.amount}</span>
          <span class="tag">估值 ${money(item.value)}</span>
          ${marketReference ? `<span class="tag">参考 ${money(marketReference.value)}${marketReference.source === "market" ? " 交易行" : ""}</span>` : ""}
          ${item.recyclePrice !== undefined ? `<span class="tag">回收 ${money(item.recyclePrice)}</span>` : ""}
          ${listed}
          ${overflow}
        </div>
      </div>
      <div class="inventory-actions">
        <button class="ghost-button" data-sell-item="${item.id}" type="button" ${item.listed ? "disabled" : ""}>出售</button>
        <input class="price-input" data-list-price="${item.id}" type="number" min="100" step="100" value="${price}" ${item.listed ? "disabled" : ""} />
        <button class="primary-button" data-list-item="${item.id}" type="button" ${item.listed ? "disabled" : ""}>上架</button>
      </div>
    </article>
  `;
}

function renderPlayerWarehouseGrid(
  warehouse: NonNullable<PlayerProfile["warehouse"]>,
  items: MetaInventoryItem[],
): string {
  const boardStyle = [
    `--cell-x:${100 / warehouse.cols}%`,
    `--cell-y:${100 / warehouse.rows}%`,
    `grid-template-columns: repeat(${warehouse.cols}, minmax(0, 1fr))`,
    `grid-template-rows: repeat(${warehouse.rows}, minmax(0, 1fr))`,
    `aspect-ratio: ${warehouse.cols} / ${warehouse.rows}`,
  ].join(";");
  return `
    <div class="warehouse-board player-storage-board" style="${boardStyle}" aria-label="player warehouse grid">
      ${renderPlayerWarehouseCells(warehouse.cols, warehouse.rows)}
      ${items.map((item) => renderPlayerWarehouseSlot(item)).join("")}
    </div>
  `;
}

function renderPlayerWarehouseCells(cols: number, rows: number): string {
  return Array.from({ length: cols * rows }, (_, index) => {
    const x = index % cols;
    const y = Math.floor(index / cols);
    return `<div class="warehouse-cell storage-cell" style="grid-column:${x + 1}; grid-row:${y + 1};"></div>`;
  }).join("");
}

function renderPlayerWarehouseSlot(item: MetaInventoryItem): string {
  const x = item.warehouseX ?? 0;
  const y = item.warehouseY ?? 0;
  const width = sanitizeItemSize(item.width);
  const height = sanitizeItemSize(item.height);
  const qualityClass = item.quality ? `quality-${item.quality}` : "";
  const slotStyle = [
    `--slot-cell-x:${100 / width}%`,
    `--slot-cell-y:${100 / height}%`,
    `grid-column:${x + 1} / span ${width}`,
    `grid-row:${y + 1} / span ${height}`,
  ].join(";");
  return `
    <div class="warehouse-slot storage-slot open ${qualityClass}" style="${slotStyle}">
      ${item.imageUrl ? `<img class="slot-image" src="${item.imageUrl}" alt="${item.name}" loading="lazy" />` : `<span class="slot-shape ${slotShape(item.format ?? "单件")}"></span>`}
      <strong>${item.name}</strong>
      <small>${item.category}${item.quality ? ` · ${item.quality}` : ""}${item.format ? ` · ${item.format}` : ""}</small>
      <em>${money(item.value)}</em>
    </div>
  `;
}

function sanitizeItemSize(value: number | undefined): number {
  return Number.isFinite(value) ? Math.max(1, Math.floor(value ?? 1)) : 1;
}

function renderMarketPanel(): string {
  const listed = tradeOrders.filter((order) => order.status === "listed");
  return `
    <div class="panel-title">
      <h3>交易行</h3>
      <span class="tag">${listed.length} 条挂单</span>
    </div>
    <div class="market-list">
      ${listed
        .map((order) => {
          const own = order.sellerId === profile?.id;
          const marketReference = order.kind === "loot"
            ? marketReferencePrice(
                {
                  name: order.itemName,
                  category: order.category,
                  quality: order.quality,
                  format: order.format,
                  width: order.width,
                  height: order.height,
                },
                order.referencePrice ?? order.price,
              )
            : null;
          return `
            <article class="market-row">
              ${order.kind === "loot" ? renderItemThumb(order.imageUrl, order.format, order.itemName) : ""}
              <div>
                <strong>${order.itemName}</strong>
                <p class="tiny muted">${kindLabel(order.kind)} · ${order.category ? `${order.category} · ` : ""}${order.sellerName} · x${order.amount}${order.quality ? ` · ${order.quality}` : ""}${marketReference ? ` · 参考 ${money(marketReference.value)}${marketReference.source === "market" ? " 交易行" : ""}` : ""}${order.recyclePrice !== undefined ? ` · 回收 ${money(order.recyclePrice)}` : ""}</p>
              </div>
              <div class="market-actions">
                <strong>${money(order.price)}</strong>
                ${
                  own
                    ? `<button class="ghost-button" data-cancel-order="${order.id}" type="button">撤回</button>`
                    : `<button class="primary-button" data-buy-order="${order.id}" type="button">买入</button>`
                }
              </div>
            </article>
          `;
        })
        .join("")}
    </div>
  `;
}

function renderCraftPanel(): string {
  return `
    <div class="panel-title">
      <h3>合成兑换</h3>
      <span class="tag">材料换道具</span>
    </div>
    <div class="craft-list">
      ${recipes
        .map((recipe) => {
          const canCraft = recipe.inputs.every((input) => inventoryCount(input.itemId) >= input.amount);
          return `
            <article class="craft-row">
              <div>
                <strong>${recipe.name}</strong>
                <p class="tiny muted">${stationLabel(recipe.station)} · ${recipe.inputs
                  .map((input) => `${itemNameById(input.itemId)} ${inventoryCount(input.itemId)}/${input.amount}`)
                  .join(" + ")} => ${recipe.output.name} x${recipe.output.amount}</p>
              </div>
              <button class="primary-button" data-craft="${recipe.id}" type="button" ${canCraft ? "" : "disabled"}>兑换</button>
            </article>
          `;
        })
        .join("")}
    </div>
  `;
}

function renderOnlinePanel(): string {
  return `
    <div class="panel-title">
      <h3>联机房间</h3>
      <span class="tag">本地模拟</span>
    </div>
    <div class="online-actions">
      <button class="primary-button" data-create-room="true" type="button">创建好友房</button>
      <div class="join-row">
        <input class="select-input" id="join-code" maxlength="8" placeholder="房间码" />
        <button class="ghost-button" data-join-room="true" type="button">加入</button>
      </div>
    </div>
    <div class="market-list">
      ${
        rooms.length === 0
          ? `<div class="empty-state">暂无房间，创建一个会生成房间码。</div>`
          : rooms
              .map(
                (room) => `
                  <article class="market-row">
                    <div>
                      <strong>${room.roomCode}</strong>
                      <p class="tiny muted">${venueName(room.venueId)} · ${modeLabel(room.auctionMode)} · ${room.playerCount}/${room.maxPlayers}</p>
                    </div>
                    <span class="tag">${room.status === "waiting" ? "等待中" : "已开局"}</span>
                  </article>
                `,
              )
              .join("")
      }
    </div>
  `;
}

function bindLobbyEvents(): void {
  document.querySelectorAll<HTMLButtonElement>("[data-lobby-tab]").forEach((button) => {
    button.addEventListener("click", () => {
      lobbyTab = button.dataset.lobbyTab as typeof lobbyTab;
      lobbyNotice = "";
      render();
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-sell-item]").forEach((button) => {
    button.addEventListener("click", () => {
      void handleQuickSell(button.dataset.sellItem ?? "");
    });
  });
  document.querySelectorAll<HTMLButtonElement>("[data-list-item]").forEach((button) => {
    button.addEventListener("click", () => {
      const id = button.dataset.listItem ?? "";
      const price = Number(document.querySelector<HTMLInputElement>(`[data-list-price="${cssEscape(id)}"]`)?.value ?? 0);
      void handleListItem(id, price);
    });
  });
  document.querySelectorAll<HTMLButtonElement>("[data-buy-order]").forEach((button) => {
    button.addEventListener("click", () => {
      void handleBuyOrder(button.dataset.buyOrder ?? "");
    });
  });
  document.querySelectorAll<HTMLButtonElement>("[data-cancel-order]").forEach((button) => {
    button.addEventListener("click", () => {
      void handleCancelOrder(button.dataset.cancelOrder ?? "");
    });
  });
  document.querySelectorAll<HTMLButtonElement>("[data-craft]").forEach((button) => {
    button.addEventListener("click", () => {
      void handleCraft(button.dataset.craft ?? "");
    });
  });
  document.querySelector<HTMLButtonElement>("[data-create-room]")?.addEventListener("click", () => {
    void handleCreateRoom();
  });
  document.querySelector<HTMLButtonElement>("[data-join-room]")?.addEventListener("click", () => {
    const code = document.querySelector<HTMLInputElement>("#join-code")?.value ?? "";
    void handleJoinRoom(code);
  });
  document.querySelector<HTMLButtonElement>("[data-reset-profile]")?.addEventListener("click", () => {
    void handleResetProfile();
  });
  document.querySelector<HTMLButtonElement>("[data-upgrade-warehouse]")?.addEventListener("click", () => {
    void handleUpgradeWarehouse();
  });
  document.querySelectorAll<HTMLButtonElement>("[data-loadout-add]").forEach((button) => {
    button.addEventListener("click", () => {
      addToolToLoadout(button.dataset.loadoutAdd as ToolId);
    });
  });
  document.querySelectorAll<HTMLButtonElement>("[data-loadout-remove]").forEach((button) => {
    button.addEventListener("click", () => {
      removeToolFromLoadout(button.dataset.loadoutRemove as ToolId);
    });
  });
  document.querySelectorAll<HTMLButtonElement>("[data-loadout-remove-index]").forEach((button) => {
    button.addEventListener("click", () => {
      removeToolFromLoadoutByIndex(Number(button.dataset.loadoutRemoveIndex ?? -1));
    });
  });
}

async function handleQuickSell(itemId: string): Promise<void> {
  const result = await metaService.quickSellInventoryItem(itemId);
  lobbyNotice = result.message;
  await refreshMeta();
  render();
}

async function handleListItem(itemId: string, price: number): Promise<void> {
  if (!profile) {
    return;
  }
  try {
    const order = await metaService.createTradeOrder({
      sellerId: profile.id,
      inventoryItemId: itemId,
      price,
    });
    lobbyNotice = `${order.itemName} 已上架，标价 ${money(order.price)}。`;
  } catch (error) {
    lobbyNotice = error instanceof Error ? error.message : "上架失败。";
  }
  await refreshMeta();
  lobbyTab = "market";
  render();
}

async function handleBuyOrder(orderId: string): Promise<void> {
  if (!profile) {
    return;
  }
  const result = await metaService.buyTradeOrder(orderId, profile.id);
  lobbyNotice = result.message;
  await refreshMeta();
  render();
}

async function handleCancelOrder(orderId: string): Promise<void> {
  const result = await metaService.cancelTradeOrder(orderId);
  lobbyNotice = result.message;
  await refreshMeta();
  render();
}

async function handleCraft(recipeId: string): Promise<void> {
  const result = await metaService.craftItem(recipeId);
  lobbyNotice = result.message;
  await refreshMeta();
  render();
}

async function handleUpgradeWarehouse(): Promise<void> {
  if (!profile) {
    return;
  }
  const result = await metaService.upgradeWarehouse(profile.id);
  lobbyNotice = result.message;
  await refreshMeta();
  lobbyTab = "inventory";
  render();
}

async function handleCreateRoom(): Promise<void> {
  if (!profile) {
    return;
  }
  try {
    const room = await onlineGateway.createFriendRoom({
      playerId: profile.id,
      roleId: state.selectedRoleId,
      venueId: state.selectedVenueId,
      auctionMode: state.selectedAuctionMode,
    });
    lobbyNotice = `好友房已创建，房间码 ${room.roomCode}。`;
  } catch (error) {
    lobbyNotice = error instanceof Error ? error.message : "创建房间失败。";
  }
  await refreshMeta();
  lobbyTab = "online";
  render();
}

async function handleJoinRoom(code: string): Promise<void> {
  try {
    const room = await onlineGateway.joinRoom(code, {
      playerId: profile?.id ?? "local-player",
      roleId: state.selectedRoleId,
      venueId: state.selectedVenueId,
      auctionMode: state.selectedAuctionMode,
    });
    lobbyNotice = `已加入房间 ${room.roomCode}，当前 ${room.playerCount}/${room.maxPlayers}。`;
  } catch (error) {
    lobbyNotice = error instanceof Error ? error.message : "加入失败。";
  }
  await refreshMeta();
  lobbyTab = "online";
  render();
}

async function handleResetProfile(): Promise<void> {
  await metaService.resetLocalData();
  lobbyNotice = "本地档案已重置。";
  lobbyTab = "profile";
  selectedLoadoutToolIds = [];
  loadoutTouched = false;
  await refreshMeta();
  render();
}

function venueIsPlayable(venueId: VenueId): boolean {
  return venues.find((venue) => venue.id === venueId)?.status === "available";
}

function startBlockReason(
  venueId: VenueId,
  loadout: { ok: boolean; message: string },
): string {
  const venue = venues.find((item) => item.id === venueId);
  if (!venue) {
    return "场次不存在。";
  }
  if (!venueIsPlayable(venueId)) {
    return `${venue.name} 需要资产 ${money(venue.minCash)}。`;
  }
  const stakeIssue = tableStakeBlockReason(venue);
  if (stakeIssue) {
    return stakeIssue;
  }
  if (warehouseBlocksVenue(venueId)) {
    return warehouseBlockMessage();
  }
  if (!loadout.ok) {
    return loadout.message;
  }
  return "";
}

function warehouseBlocksVenue(venueId: VenueId): boolean {
  const venue = venues.find((item) => item.id === venueId);
  return Boolean(
    profile &&
      venue?.matchFormat === "single" &&
      profile.warehouse.overflowItemCount > 0,
  );
}

function tableStakeBlockReason(venue: VenueDefinition): string {
  if (!profile || venue.matchFormat !== "single") {
    return "";
  }
  const available = profile.cash + Math.max(0, CREDIT_LIMIT - profile.debt);
  if (available >= venue.tableStake) {
    return "";
  }
  return `${venue.name} 需要入桌资金 ${money(venue.tableStake)}（现金 + 剩余信用），当前可用 ${money(available)}。`;
}

function warehouseBlockMessage(): string {
  const warehouse = profile?.warehouse;
  if (!warehouse || warehouse.overflowItemCount <= 0) {
    return "";
  }
  return `玩家仓库溢出 ${warehouse.overflowItemCount} 件 / ${warehouse.overflowCells} 格，先出售、上架或升级仓库后才能继续普通拍卖。`;
}

function inventoryCount(itemId: string): number {
  return inventory
    .filter((item) => !item.listed && item.itemId === itemId)
    .reduce((sum, item) => sum + item.amount, 0);
}

function toolCount(toolId: ToolId): number {
  return inventory
    .filter((item) => !item.listed && item.toolId === toolId)
    .reduce((sum, item) => sum + item.amount, 0);
}

function selectedToolCount(toolId: ToolId): number {
  return selectedLoadoutToolIds.filter((id) => id === toolId).length;
}

function matchToolCount(toolId: ToolId): number {
  return matchToolLoadout.filter((id) => id === toolId).length;
}

function availableToolCopies(toolId: ToolId, venueId: VenueId): number {
  return venueId === "practice-eight" ? LOADOUT_MAX : toolCount(toolId);
}

function normalizeSelectedLoadout(): void {
  selectedLoadoutToolIds = normalizedLoadoutForVenue(
    state.selectedVenueId,
    selectedLoadoutToolIds,
  );
  if (selectedLoadoutToolIds.length === 0 && !loadoutTouched) {
    selectedLoadoutToolIds = defaultLoadoutForVenue(state.selectedVenueId);
  }
}

function normalizedLoadoutForVenue(venueId: VenueId, loadout: ToolId[]): ToolId[] {
  const counts = new Map<ToolId, number>();
  const validToolIds = new Set(intelTools.map((tool) => tool.id));
  const next: ToolId[] = [];
  for (const toolId of loadout) {
    if (!validToolIds.has(toolId) || next.length >= LOADOUT_MAX) {
      continue;
    }
    const used = counts.get(toolId) ?? 0;
    if (used >= availableToolCopies(toolId, venueId)) {
      continue;
    }
    counts.set(toolId, used + 1);
    next.push(toolId);
  }
  return next;
}

function defaultLoadoutForVenue(venueId: VenueId): ToolId[] {
  const next: ToolId[] = [];
  for (const toolId of DEFAULT_LOADOUT_ORDER) {
    if (next.length >= Math.min(3, LOADOUT_MAX)) {
      break;
    }
    if (availableToolCopies(toolId, venueId) > 0) {
      next.push(toolId);
    }
  }
  return next;
}

function loadoutValidation(venueId: VenueId): { ok: boolean; message: string } {
  const count = selectedLoadoutToolIds.length;
  if (count < LOADOUT_MIN) {
    return { ok: false, message: `至少携带 ${LOADOUT_MIN} 个道具才能开场。` };
  }
  if (count > LOADOUT_MAX) {
    return { ok: false, message: `最多只能携带 ${LOADOUT_MAX} 个道具。` };
  }
  for (const tool of intelTools) {
    if (selectedToolCount(tool.id) > availableToolCopies(tool.id, venueId)) {
      return { ok: false, message: `${tool.name} 库存不足，先卸下或补货。` };
    }
  }
  return { ok: true, message: `已携带 ${count} 个道具。` };
}

function addToolToLoadout(toolId: ToolId): void {
  loadoutTouched = true;
  if (selectedLoadoutToolIds.length >= LOADOUT_MAX) {
    lobbyNotice = `每场最多只能带 ${LOADOUT_MAX} 个道具。`;
    render();
    return;
  }
  if (selectedToolCount(toolId) >= availableToolCopies(toolId, state.selectedVenueId)) {
    lobbyNotice = "这个道具可携带数量不足。";
    render();
    return;
  }
  selectedLoadoutToolIds = [...selectedLoadoutToolIds, toolId];
  lobbyNotice = "";
  render();
}

function removeToolFromLoadout(toolId: ToolId): void {
  const index = selectedLoadoutToolIds.lastIndexOf(toolId);
  removeToolFromLoadoutByIndex(index);
}

function removeToolFromLoadoutByIndex(index: number): void {
  if (index < 0 || index >= selectedLoadoutToolIds.length) {
    return;
  }
  loadoutTouched = true;
  selectedLoadoutToolIds = selectedLoadoutToolIds.filter((_, current) => current !== index);
  lobbyNotice = "";
  render();
}

function removeToolFromMatchLoadout(toolId: ToolId): void {
  const index = matchToolLoadout.indexOf(toolId);
  if (index < 0) {
    return;
  }
  matchToolLoadout = matchToolLoadout.filter((_, current) => current !== index);
}

function kindLabel(kind: MetaInventoryItem["kind"] | TradeOrder["kind"]): string {
  const labels: Record<MetaInventoryItem["kind"], string> = {
    loot: "藏品",
    tool: "道具",
    material: "材料",
  };
  return labels[kind];
}

function stationLabel(station: CraftRecipe["station"]): string {
  const labels: Record<CraftRecipe["station"], string> = {
    appraisal: "鉴定台",
    workshop: "工坊",
    broker: "经纪人",
  };
  return labels[station];
}

function itemNameById(itemId: string): string {
  const existing = inventory.find((item) => item.itemId === itemId);
  if (existing) {
    return existing.name;
  }
  const tool = intelTools.find((item) => item.id === itemId);
  const materialNames: Record<string, string> = {
    "antique-token": "古董残片",
    "broker-note": "经纪人便签",
    "blank-card": "空白鉴定卡",
    "red-seal": "红封印记",
    "scan-core": "扫描芯片",
  };
  return tool?.name ?? materialNames[itemId] ?? itemId;
}

interface MarketReferenceTarget {
  name: string;
  category?: string;
  quality?: ItemQuality;
  format?: ItemFormat;
  width?: number;
  height?: number;
}

function marketReferencePrice(
  target: MarketReferenceTarget,
  fallback: number,
): { value: number; source: "market" | "default"; sampleCount: number } {
  const now = Date.now();
  const prices = tradeOrders
    .filter((order) => order.kind === "loot" && order.status === "sold")
    .filter((order) => now - tradeTime(order) <= MARKET_REFERENCE_WINDOW_MS)
    .filter((order) => tradeMatchesReferenceTarget(order, target))
    .flatMap((order) =>
      Array.from({ length: Math.max(1, order.amount) }, () => order.price / Math.max(1, order.amount)),
    );

  if (prices.length === 0) {
    return {
      value: visiblePriceStep(fallback),
      source: "default",
      sampleCount: 0,
    };
  }

  const average = prices.reduce((sum, price) => sum + price, 0) / prices.length;
  return {
    value: visiblePriceStep(average),
    source: "market",
    sampleCount: prices.length,
  };
}

function tradeTime(order: TradeOrder): number {
  return order.soldAt ?? order.createdAt ?? 0;
}

function tradeMatchesReferenceTarget(order: TradeOrder, target: MarketReferenceTarget): boolean {
  if (order.itemName !== target.name) {
    return false;
  }
  if (target.category && order.category && order.category !== target.category) {
    return false;
  }
  if (target.quality && order.quality && order.quality !== target.quality) {
    return false;
  }
  if (target.format && order.format && order.format !== target.format) {
    return false;
  }
  if (
    target.width !== undefined &&
    order.width !== undefined &&
    sanitizeItemSize(order.width) !== sanitizeItemSize(target.width)
  ) {
    return false;
  }
  if (
    target.height !== undefined &&
    order.height !== undefined &&
    sanitizeItemSize(order.height) !== sanitizeItemSize(target.height)
  ) {
    return false;
  }
  return true;
}

function suggestedListPrice(item: MetaInventoryItem): number {
  const premium = item.kind === "loot" ? 1.18 : 1.08;
  const base = item.kind === "loot"
    ? marketReferencePrice(
        {
          name: item.name,
          category: item.category,
          quality: item.quality,
          format: item.format,
          width: item.width,
          height: item.height,
        },
        item.referencePrice ?? item.value,
      ).value
    : item.value;
  return Math.max(100, Math.round((base * item.amount * premium) / 100) * 100);
}

function venueName(venueId: VenueId): string {
  return venues.find((venue) => venue.id === venueId)?.name ?? "未知场次";
}

function cssEscape(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function renderMatch(): void {
  const lot = state.currentLot;
  if (!lot) {
    return;
  }
  const human = humanPlayer(state);
  const venue = venues.find((item) => item.id === state.selectedVenueId);
  const eightRunMode = venue?.matchFormat === "eight-run";
  const reveal = state.phase === "reveal" ? getRevealSnapshot(lot, true) : null;
  const revealRunning = state.phase === "reveal" && reveal ? !reveal.complete : false;
  app.innerHTML = `
    <div class="app">
      ${topbar(
        eightRunMode ? `第 ${state.roundIndex + 1}/${state.totalRounds} 轮` : "本仓拍卖",
        eightRunMode
          ? `${venue?.name ?? "入门单仓"} · ${modeLabel(state.selectedAuctionMode)} · ${roleNames[human.roleId]} · 现金 ${money(human.cash)} · 剩余信用 ${money(remainingCredit(human))} · 债务 ${money(human.debt)}`
          : `${venue?.name ?? "入门单仓"} · ${modeLabel(state.selectedAuctionMode)} · ${roleNames[human.roleId]}`,
      )}
      <main class="shell ${revealRunning ? "reveal-skip-screen" : ""}" ${revealRunning ? `data-reveal-skip="true"` : ""}>
        <div class="status-bar">
          <span class="tag">${phaseLabel(state.phase)}</span>
          <span class="tag">${modeLabel(state.selectedAuctionMode)}</span>
          <span class="tag">${eightRunMode ? "八仓练习" : "单仓结算"}</span>
          <span class="tag">携带道具 ${matchToolLoadout.length}/${matchInitialToolCount}</span>
          <span class="tag">当前仓库：${lot.category}</span>
          ${state.phase === "bid" ? `<span class="tag warn">${currentBidMultiplier(state).toFixed(1)}x 档</span>` : ""}
          <span class="tag warn">真实价值隐藏</span>
        </div>
        ${eightRunMode ? `<div class="progress-track" aria-label="round progress">
          <div class="progress-fill" style="width:${((state.roundIndex + 1) / state.totalRounds) * 100}%"></div>
        </div>` : ""}
        <section class="match-layout">
          <aside class="panel info-rail">
            ${renderLotInfo(lot)}
            ${state.phase === "reveal" && state.records.length > 0 ? renderBidBoard(state.records[state.records.length - 1]) : ""}
            ${renderPlayers(eightRunMode)}
            ${renderNotes()}
          </aside>
          <section class="warehouse-stage">
            ${renderLot(lot)}
          </section>
        </section>
        <section class="floating-actions">
          ${renderPhaseControl()}
        </section>
        ${renderItemCandidatePanel(lot)}
      </main>
    </div>
  `;
  bindMatchEvents();
  syncRevealAnimation();
}

function renderFinished(): void {
  const venue = venues.find((item) => item.id === state.selectedVenueId);
  const singleMode = venue?.matchFormat === "single";
  if (singleMode) {
    renderSingleFinished(venue);
    return;
  }

  const ranking = sortedPlayers(state.players);
  const visibleRecords =
    state.selectedAuctionMode === "open"
      ? state.records
      : state.records.filter((record) => record.winnerId === "p1");
  const bestDeal = [...visibleRecords].sort((a, b) => b.profit - a.profit)[0];
  const worstDeal = [...visibleRecords].sort((a, b) => a.profit - b.profit)[0];
  app.innerHTML = `
    <div class="app">
      ${topbar("结算复盘", `${venue?.name ?? "八仓练习"} · ${modeLabel(state.selectedAuctionMode)} · 八仓练习复盘`)}
      <main class="shell summary-grid">
        <section class="panel">
          <div class="panel-title">
            <h2>最终排名</h2>
            <button class="primary-button" id="restart-game">返回大厅</button>
          </div>
          <div class="stack">
            ${ranking
              .map(
                (player, index) => `
                  <div class="kv">
                    <span>${index + 1}. ${player.name}<br /><span class="tiny muted">${roleNames[player.roleId]} · 藏品 ${player.inventory.length} 件</span></span>
                    <strong>${money(playerNetWorth(player))}</strong>
                  </div>
                `,
              )
              .join("")}
          </div>
          <div class="tag-row">
            <span class="tag">最大捡漏：${bestDeal ? `${bestDeal.lotName} ${money(bestDeal.profit)}` : "暗价隐藏"}</span>
            <span class="tag danger">最大亏损：${worstDeal ? `${worstDeal.lotName} ${money(worstDeal.profit)}` : "暗价隐藏"}</span>
          </div>
          <div class="settle-actions">
            <button class="ghost-button" disabled>练习模式不入库</button>
            <button class="ghost-button" id="go-market">去交易行</button>
          </div>
          ${lobbyNotice ? `<div class="notice">${lobbyNotice}</div>` : ""}
        </section>
        <section class="panel">
          <div class="panel-title">
            <h2>逐轮复盘</h2>
            <span class="tag">本地复盘</span>
          </div>
          <div class="record-row header">
            <span>轮次</span><span>拍品</span><span>${state.selectedAuctionMode === "open" ? "成交" : "名次"}</span><span>真值</span><span>${state.selectedAuctionMode === "open" ? "盈亏" : "你的结果"}</span>
          </div>
          ${state.records.map((record) => recordRow(record)).join("")}
        </section>
      </main>
    </div>
  `;
  document.querySelector<HTMLButtonElement>("#restart-game")?.addEventListener("click", () => {
    state = createSetupState();
    lobbyNotice = "";
    matchToolLoadout = [];
    matchInitialToolCount = 0;
    inspectedItemId = null;
    void refreshMeta().then(() => render());
  });
  document.querySelector<HTMLButtonElement>("#go-market")?.addEventListener("click", () => {
    state = createSetupState();
    lobbyTab = "market";
    lobbyNotice = "";
    matchToolLoadout = [];
    matchInitialToolCount = 0;
    inspectedItemId = null;
    void refreshMeta().then(() => render());
  });
  document.querySelector<HTMLButtonElement>("#claim-match")?.addEventListener("click", () => {
    void claimMatchToProfile();
  });
}

function renderSingleFinished(venue: VenueDefinition | undefined): void {
  const record = state.records[state.records.length - 1];
  const winner = record ? state.players.find((player) => player.id === record.winnerId) : null;
  const humanWon = record?.winnerId === "p1" && !!state.currentLot;
  const claimId = matchClaimId();
  const alreadyClaimed = claimedMatchIds.has(claimId);
  const autoClaiming = autoClaimingMatchId === claimId;
  const resultClass = record ? profitToneClass(record.profit) : "flat";
  app.innerHTML = `
    <div class="app">
      ${topbar("本仓结算", `${venue?.name ?? "入门单仓"} · ${modeLabel(state.selectedAuctionMode)} · 开仓结果`)}
      <main class="shell single-summary">
        <section class="panel">
          <div class="panel-title">
            <h2>本仓盈亏</h2>
            <button class="primary-button" id="restart-game">返回大厅</button>
          </div>
          <div class="settlement-result ${resultClass}">
            <span>${record?.winnerId ? `${winner?.name ?? "玩家"}拍中` : "本仓流拍"}</span>
            <strong>${record?.winnerId ? profitResultText(record.profit) : "无成交"}</strong>
            <p>${record ? singleSettlementDetail(record, winner) : "没有成交价，也没有盈亏。"}</p>
          </div>
          ${
            record
              ? `<div class="settlement-facts">
                  <div class="kv"><span>成交价</span><strong>${record.winnerId ? money(record.winningBid) : "流拍"}</strong></div>
                  <div class="kv"><span>开仓真值</span><strong>${money(record.trueValue)}</strong></div>
                  <div class="kv"><span>你的结果</span><strong>${singleHumanResult(record)}</strong></div>
                </div>`
              : ""
          }
          <div class="settle-actions">
            ${
              humanWon
                ? `<button class="primary-button" id="claim-match" disabled>${alreadyClaimed ? "已入库" : autoClaiming ? "入库中" : "自动入库"}</button>`
                : `<button class="ghost-button" disabled>${record?.winnerId ? "本仓未拍中，无入库" : "流拍无入库"}</button>`
            }
            <button class="ghost-button" id="go-market">去交易行</button>
          </div>
          ${lobbyNotice ? `<div class="notice">${lobbyNotice}</div>` : ""}
        </section>
      </main>
    </div>
  `;
  document.querySelector<HTMLButtonElement>("#restart-game")?.addEventListener("click", () => {
    state = createSetupState();
    lobbyNotice = "";
    matchToolLoadout = [];
    matchInitialToolCount = 0;
    inspectedItemId = null;
    void refreshMeta().then(() => render());
  });
  document.querySelector<HTMLButtonElement>("#go-market")?.addEventListener("click", () => {
    state = createSetupState();
    lobbyTab = "market";
    lobbyNotice = "";
    matchToolLoadout = [];
    matchInitialToolCount = 0;
    inspectedItemId = null;
    void refreshMeta().then(() => render());
  });
  document.querySelector<HTMLButtonElement>("#claim-match")?.addEventListener("click", () => {
    void claimMatchToProfile();
  });
  if (humanWon && !alreadyClaimed && !autoClaiming) {
    void claimMatchToProfile();
  }
}

function profitToneClass(profit: number): string {
  if (profit > 0) return "profit";
  if (profit < 0) return "loss";
  return "flat";
}

function profitResultText(profit: number): string {
  if (profit > 0) return `赚 ${money(profit)}`;
  if (profit < 0) return `亏 ${money(Math.abs(profit))}`;
  return "持平";
}

function singleSettlementDetail(record: AuctionRecord, winner: PlayerState | null | undefined): string {
  if (!record.winnerId) {
    return "没人过成交线，本仓没有盈亏。";
  }
  const result = record.profit > 0 ? "赚了" : record.profit < 0 ? "亏了" : "刚好持平";
  return `${winner?.name ?? "玩家"}以 ${money(record.winningBid)} 拍下，开仓真值 ${money(record.trueValue)}，${result}。`;
}

function singleHumanResult(record: AuctionRecord): string {
  if (record.winnerId === "p1") {
    return profitResultText(record.profit);
  }
  if (!record.winnerId) {
    return "流拍";
  }
  return "未中标";
}

async function claimMatchToProfile(): Promise<void> {
  const lot = state.currentLot;
  const record = state.records[state.records.length - 1];
  if (!lot || !record || record.winnerId !== "p1") {
    lobbyNotice = "这仓没有可入库的战利品。";
    render();
    return;
  }
  const claimId = matchClaimId();
  if (claimedMatchIds.has(claimId) || autoClaimingMatchId === claimId) {
    return;
  }
  autoClaimingMatchId = claimId;
  render();
  const result: MatchClaimResult = await metaService.claimLotWin({
    claimId,
    playerId: profile?.id ?? "local-player",
    lot,
    winningBid: record.winningBid,
  });
  if (result.ok) {
    claimedMatchIds.add(claimId);
  }
  autoClaimingMatchId = null;
  lobbyNotice = result.message;
  await refreshMeta();
  render();
}

function matchClaimId(): string {
  const record = state.records[state.records.length - 1];
  return `${state.seed}-${state.selectedVenueId}-${record?.round ?? state.roundIndex}-${record?.lotName ?? "none"}-${record?.winningBid ?? 0}`;
}

function renderLot(lot: NonNullable<GameState["currentLot"]>): string {
  const revealed = state.phase === "reveal";
  return `
    <div class="warehouse-top">
      ${state.lastBidSnapshot ? renderBidQuoteTicker(state.lastBidSnapshot) : ""}
      <div class="warehouse-head">
        <div>
          <p class="lot-category">${lot.category}</p>
          <h2 class="lot-title">${lot.name}</h2>
        </div>
        <div class="warehouse-readout">
          <span>${lot.warehouseCols}x${lot.warehouseRows}</span>
          <span>${scanModeLabel(state.warehouseScanMode, revealed, lot)}</span>
        </div>
      </div>
    </div>
    ${renderWarehouseGrid(lot, revealed)}
  `;
}

function renderLotInfo(lot: NonNullable<GameState["currentLot"]>): string {
  const revealed = state.phase === "reveal";
  const estimate = visiblePriceEstimate(lot, state.warehouseScanMode, revealed);
  const knownIds = new Set([
    ...state.revealedShapeItemIds,
    ...state.revealedQualityItemIds,
    ...state.revealedIdentityItemIds,
  ]);
  const itemCount =
    state.warehouseScanMode === "covered" && !revealed
      ? knownIds.size > 0
        ? `已知 ${knownIds.size}`
        : "未知"
      : lot.contents.length;
  return `
    <section class="info-block">
      <div class="panel-title">
        <h3>${lot.name}</h3>
        <span class="tag">${lot.category}</span>
      </div>
      <p class="lot-hook compact">${lot.hook}</p>
      <div class="tag-row">
        ${lot.tags.map((tag) => `<span class="tag">${tag}</span>`).join("")}
      </div>
      <div class="lot-meter compact-meter">
        <div class="meter-cell"><span>${estimate.label}</span><strong>${money(estimate.value)}</strong><small>${estimate.detail}</small></div>
        <div class="meter-cell"><span>仓库</span><strong>${lot.warehouseCols}x${lot.warehouseRows}</strong></div>
        <div class="meter-cell"><span>视野</span><strong>${scanModeLabel(state.warehouseScanMode, revealed, lot)}</strong></div>
      </div>
      <div class="warehouse-side">
        <div class="kv"><span>物品数量</span><strong>${itemCount}</strong></div>
        <div class="kv"><span>年代</span><strong>${lot.visibleAge}</strong></div>
        <div class="kv"><span>成色</span><strong>${lot.visibleWear}</strong></div>
        <div class="kv"><span>热度</span><strong>${lot.visibleHeat}</strong></div>
        <div class="kv"><span>赝品风险</span><strong>${Math.round(lot.fakeRisk * 100)}%</strong></div>
      </div>
      ${state.valueHints.length > 0 ? `<div class="hint-list">${state.valueHints.map((hint) => `<span>${hint}</span>`).join("")}</div>` : ""}
    </section>
    <section class="info-block">
      <div class="panel-title">
        <h3>仓库线索</h3>
        <span class="tiny muted">真假混合</span>
      </div>
      <ul class="clue-list">
        ${lot.publicClues.map((clue) => `<li>${clue.text}</li>`).join("")}
        ${state.publicRumors.map((rumor) => `<li>${rumor}</li>`).join("")}
      </ul>
    </section>
  `;
}

function renderWarehouseGrid(
  lot: NonNullable<GameState["currentLot"]>,
  revealed: boolean,
): string {
  const mode = revealed ? "full" : state.warehouseScanMode;
  const reveal = getRevealSnapshot(lot, revealed);
  const boardStyle = [
    `--cell-x:${100 / lot.warehouseCols}%`,
    `--cell-y:${100 / lot.warehouseRows}%`,
    `grid-template-columns: repeat(${lot.warehouseCols}, minmax(0, 1fr))`,
    `grid-template-rows: repeat(${lot.warehouseRows}, minmax(0, 1fr))`,
    `aspect-ratio: ${lot.warehouseCols} / ${lot.warehouseRows}`,
  ].join(";");
  const cellGrid = renderWarehouseCells(lot);
  return `
    <div class="warehouse-board ${!revealed && mode === "covered" ? "covered-grid" : ""} ${revealed ? `revealed ${reveal.complete ? "reveal-complete" : "revealing"}` : `scan-${mode}`}" ${revealed && !reveal.complete ? `data-reveal-skip="true"` : ""} style="${boardStyle}" aria-label="warehouse grid">
      ${cellGrid}
      ${lot.contents
        .map((item, index) => {
          if (revealed && index >= reveal.visibleCount && index !== reveal.activeIndex) {
            return "";
          }
          const itemView = itemIntelView(item, mode, revealed);
          if (!itemView.full && !itemView.shapeKnown && !itemView.qualityKnown && !itemView.identityKnown) {
            return "";
          }
          const slotStyle = [
            `--slot-cell-x:${100 / item.width}%`,
            `--slot-cell-y:${100 / item.height}%`,
            `grid-column:${item.x + 1} / span ${item.width}`,
            `grid-row:${item.y + 1} / span ${item.height}`,
          ].join(";");
          const active = revealed && index === reveal.activeIndex;
          const red = isRedRevealItem(item);
          const revealRed = revealed && red;
          if (active) {
            return `
              <div class="warehouse-slot reveal-spinner-slot ${revealRed ? "reveal-red-candidate" : ""}" style="${slotStyle}">
                <span class="reveal-spinner" aria-hidden="true"></span>
              </div>
            `;
          }
          const justOpened = revealed && index === reveal.visibleCount - 1 && !reveal.complete;
          const qualityClass = itemView.qualityKnown ? `quality-${item.quality ?? "普通"}` : "";
          const shapeClass = itemView.shapeKnown ? slotShape(item.format ?? "单件") : "unknown";
          const inspectable = !revealed && itemView.shapeKnown;
          const inspectAttrs = inspectable
            ? `role="button" tabindex="0" data-inspect-item-id="${item.id}" aria-label="查看 ${itemSizeLabel(item)} 可能藏品"`
            : "";
          return `
            <div class="warehouse-slot open ${revealed ? "reveal-slot" : ""} ${justOpened ? "reveal-just-opened" : ""} ${revealRed ? "reveal-red" : ""} ${qualityClass} ${inspectable ? "inspectable" : ""} ${inspectedItemId === item.id ? "selected-inspect" : ""}" ${inspectAttrs} style="${slotStyle}">
              ${itemView.identityKnown && item.imageUrl ? `<img class="slot-image" src="${item.imageUrl}" alt="${item.name}" loading="lazy" />` : `<span class="slot-shape ${shapeClass}"></span>`}
              ${warehouseSlotText(item, itemView)}
            </div>
          `;
        })
        .join("")}
    </div>
  `;
}

function renderWarehouseCells(lot: NonNullable<GameState["currentLot"]>): string {
  const cellCount = lot.warehouseCols * lot.warehouseRows;
  return Array.from({ length: cellCount }, (_, index) => {
    const x = index % lot.warehouseCols;
    const y = Math.floor(index / lot.warehouseCols);
    return `<div class="warehouse-cell" style="grid-column:${x + 1}; grid-row:${y + 1};"></div>`;
  }).join("");
}

function getRevealSnapshot(
  lot: NonNullable<GameState["currentLot"]>,
  revealed: boolean,
): { visibleCount: number; activeIndex: number; complete: boolean } {
  if (!revealed) {
    return { visibleCount: lot.contents.length, activeIndex: -1, complete: true };
  }
  const key = revealKey(lot);
  const visibleCount =
    revealState.key === key ? Math.min(revealState.visibleCount, lot.contents.length) : 0;
  const activeIndex =
    revealState.key === key
      ? revealState.activeIndex
      : lot.contents.length > 0
        ? 0
        : -1;
  return {
    visibleCount,
    activeIndex,
    complete: visibleCount >= lot.contents.length && activeIndex < 0,
  };
}

function revealKey(lot: NonNullable<GameState["currentLot"]>): string {
  return `${state.roundIndex}:${lot.id}:${state.records.length}`;
}

function isRedRevealItem(item: WarehouseItem): boolean {
  return item.rarity === "史诗" || item.quality === "孤品";
}

interface ItemIntelView {
  full: boolean;
  shapeKnown: boolean;
  qualityKnown: boolean;
  identityKnown: boolean;
}

function itemIntelView(
  item: WarehouseItem,
  globalMode: GameState["warehouseScanMode"] | "full",
  revealed: boolean,
): ItemIntelView {
  const full = revealed || globalMode === "full";
  const identityKnown = full || globalMode === "identity" || state.revealedIdentityItemIds.includes(item.id);
  const qualityKnown = full || globalMode === "quality" || state.revealedQualityItemIds.includes(item.id);
  const shapeKnown =
    full ||
    identityKnown ||
    qualityKnown ||
    globalMode === "size" ||
    state.revealedShapeItemIds.includes(item.id);
  return {
    full,
    shapeKnown,
    qualityKnown,
    identityKnown,
  };
}

const UNKNOWN_CELL_FLOOR = 100;

const QUALITY_CELL_FLOOR: Record<NonNullable<WarehouseItem["quality"]>, number> = {
  残损: 100,
  普通: 100,
  良好: 500,
  精品: 1700,
  孤品: 6100,
};

const RARITY_CELL_FLOOR: Record<WarehouseItem["rarity"], number> = {
  普通: 100,
  精良: 500,
  稀有: 1700,
  史诗: 6100,
};

const FORMAT_FLOOR_FACTOR: Record<NonNullable<WarehouseItem["format"]>, number> = {
  单件: 1,
  套装: 1.12,
  箱装: 0.92,
  票据: 0.86,
  器械: 1.02,
  影像: 1.04,
  饰品: 1.1,
};

type EstimateQuality = NonNullable<WarehouseItem["quality"]>;

interface PriceEstimateBreakdown {
  value: number;
  hasVisibleInfo: boolean;
  detail: string;
}

function visiblePriceEstimate(
  lot: NonNullable<GameState["currentLot"]>,
  mode: GameState["warehouseScanMode"],
  revealed: boolean,
): { label: string; value: number; detail: string } {
  if (revealed || mode === "full") {
    return {
      label: "开箱价值",
      value: lot.trueValue,
      detail: "成交后结算真值",
    };
  }

  const breakdown = visiblePriceBreakdown(lot, mode);
  if (!breakdown.hasVisibleInfo) {
    const cellCount = lot.warehouseCols * lot.warehouseRows;
    return {
      label: "最低估价",
      value: visiblePriceStep(cellCount * UNKNOWN_CELL_FLOOR),
      detail: `${cellCount} 格未知，按最低白格`,
    };
  }

  return {
    label: "最低估价",
    value: visiblePriceStep(breakdown.value),
    detail: breakdown.detail,
  };
}

function visiblePriceBreakdown(
  lot: NonNullable<GameState["currentLot"]>,
  mode: GameState["warehouseScanMode"],
): PriceEstimateBreakdown {
  const qualityCells: Record<EstimateQuality, number> = {
    残损: 0,
    普通: 0,
    良好: 0,
    精品: 0,
    孤品: 0,
  };
  let value = 0;
  let visibleCells = 0;
  let identityOnlyCells = 0;
  let shapeOnlyCells = 0;
  let hasVisibleInfo = false;

  lot.contents.forEach((item) => {
    const view = itemIntelView(item, mode, false);
    const area = item.width * item.height;
    const formatFactor = FORMAT_FLOOR_FACTOR[item.format ?? "单件"] ?? 1;
    const identityFloor = visiblePriceStep(RARITY_CELL_FLOOR[item.rarity] * formatFactor);
    const qualityFloor = QUALITY_CELL_FLOOR[item.quality ?? "普通"];

    if (view.identityKnown || view.qualityKnown || view.shapeKnown) {
      hasVisibleInfo = true;
      visibleCells += area;
    }

    if (view.identityKnown && view.qualityKnown) {
      qualityCells[item.quality ?? "普通"] += area;
      value += area * Math.max(identityFloor, qualityFloor);
      return;
    }
    if (view.qualityKnown) {
      qualityCells[item.quality ?? "普通"] += area;
      value += area * qualityFloor;
      return;
    }
    if (view.identityKnown) {
      identityOnlyCells += area;
      value += area * identityFloor;
      return;
    }
    if (view.shapeKnown) {
      shapeOnlyCells += area;
      value += area * UNKNOWN_CELL_FLOOR;
    }
  });

  if (!hasVisibleInfo) {
    return {
      value: 0,
      hasVisibleInfo: false,
      detail: "",
    };
  }

  const allItemsVisible = lot.contents.every((item) => {
    const view = itemIntelView(item, mode, false);
    return view.identityKnown || view.qualityKnown || view.shapeKnown;
  });
  const hiddenCells = allItemsVisible
    ? 0
    : Math.max(0, lot.warehouseCols * lot.warehouseRows - visibleCells);
  value += hiddenCells * UNKNOWN_CELL_FLOOR;

  return {
    value,
    hasVisibleInfo: true,
    detail: estimateBreakdownText(qualityCells, identityOnlyCells, shapeOnlyCells, hiddenCells),
  };
}

function estimateBreakdownText(
  qualityCells: Record<EstimateQuality, number>,
  identityOnlyCells: number,
  shapeOnlyCells: number,
  hiddenCells: number,
): string {
  const colorLabels: Record<EstimateQuality, string> = {
    残损: "残",
    普通: "白",
    良好: "绿",
    精品: "蓝",
    孤品: "红",
  };
  const qualityText = (Object.keys(qualityCells) as EstimateQuality[])
    .filter((quality) => qualityCells[quality] > 0)
    .map((quality) => `${qualityCells[quality]}${colorLabels[quality]}格`)
    .join(" + ");
  return [
    qualityText,
    identityOnlyCells > 0 ? `${identityOnlyCells}本体格` : "",
    shapeOnlyCells > 0 ? `${shapeOnlyCells}轮廓格按白格` : "",
    hiddenCells > 0 ? `${hiddenCells}未知格按白格` : "",
  ]
    .filter(Boolean)
    .join(" + ");
}

function visibleBidAsk(
  baseEstimate: number,
  multiplier: number,
  finalStep: boolean,
  finalThreshold = 0,
): number {
  return finalStep ? visiblePriceStep(finalThreshold) : visiblePriceStep(baseEstimate * multiplier);
}

function visiblePriceStep(value: number): number {
  return Math.max(100, Math.round(value / 100) * 100);
}

function warehouseSlotText(
  item: NonNullable<GameState["currentLot"]>["contents"][number],
  view: ItemIntelView,
): string {
  if (!view.full && !view.shapeKnown && !view.qualityKnown && !view.identityKnown) {
    return "";
  }
  return `
    <strong>${warehouseItemTitle(item, view)}</strong>
    <small>${warehouseItemDetail(item, view)}</small>
    <em>${view.full ? money(item.value) : itemSizeLabel(item)}</em>
  `;
}

function warehouseItemTitle(
  item: NonNullable<GameState["currentLot"]>["contents"][number],
  view: ItemIntelView,
): string {
  if (view.full || view.identityKnown) {
    return item.name;
  }
  if (view.qualityKnown) {
    return item.quality ?? "普通";
  }
  if (view.shapeKnown) {
    return visibleItemLabel(item.format ?? "单件");
  }
  return "未知物件";
}

function warehouseItemDetail(
  item: NonNullable<GameState["currentLot"]>["contents"][number],
  view: ItemIntelView,
): string {
  if (view.full) {
    return `${item.rarity} · ${item.quality ?? "普通"} · ${item.format ?? "单件"}`;
  }
  if (view.identityKnown) {
    return `${item.format ?? "单件"} · ${view.qualityKnown ? item.quality ?? "普通" : "品质未知"}`;
  }
  if (view.qualityKnown) {
    return `${visibleQuality(item.quality ?? "普通")} · ${visibleItemLabel(item.format ?? "单件")}`;
  }
  if (view.shapeKnown) {
    return "轮廓已知 · 品质未知";
  }
  return "信息未知";
}

function itemSizeLabel(item: NonNullable<GameState["currentLot"]>["contents"][number]): string {
  return `${item.width}x${item.height}`;
}

function scanModeLabel(
  mode: GameState["warehouseScanMode"],
  revealed: boolean,
  lot?: NonNullable<GameState["currentLot"]>,
): string {
  if (revealed) return "开箱全显";
  if (lot && mode === "covered") {
    const total = Math.max(1, lot.contents.length);
    const identityCount = countKnownItems(lot, state.revealedIdentityItemIds);
    const qualityCount = countKnownItems(lot, state.revealedQualityItemIds);
    const shapeCount = countKnownItems(lot, [
      ...state.revealedShapeItemIds,
      ...state.revealedIdentityItemIds,
    ]);
    if (identityCount > 0) {
      return identityCount >= total ? "全场本体" : `本体 ${identityCount}/${total}`;
    }
    if (qualityCount > 0) {
      return qualityCount >= total ? "全场品质" : `品质 ${qualityCount}/${total}`;
    }
    if (shapeCount > 0) {
      return shapeCount >= total ? "全场轮廓" : `轮廓 ${shapeCount}/${total}`;
    }
  }
  const labels: Record<GameState["warehouseScanMode"], string> = {
    covered: "遮盖",
    size: "轮廓占格",
    quality: "品质颜色",
    identity: "物品本体",
    full: "完整信息",
  };
  return labels[mode];
}

function countKnownItems(
  lot: NonNullable<GameState["currentLot"]>,
  itemIds: string[],
): number {
  const knownIds = new Set(itemIds);
  return lot.contents.filter((item) => knownIds.has(item.id)).length;
}

function visibleItemLabel(format: string): string {
  const labels: Record<string, string> = {
    单件: "单件轮廓",
    套装: "成套物件",
    箱装: "封箱货",
    票据: "纸本文档",
    器械: "硬质器械",
    影像: "影像资料",
    饰品: "小件饰品",
  };
  return labels[format] ?? "未知物件";
}

function visibleQuality(quality: string): string {
  const labels: Record<string, string> = {
    残损: "破损明显",
    普通: "成色一般",
    良好: "保存较好",
    精品: "保护严实",
    孤品: "单独封存",
  };
  return labels[quality] ?? "成色未知";
}

function slotShape(format: string): string {
  const shapes: Record<string, string> = {
    单件: "single",
    套装: "set",
    箱装: "crate",
    票据: "paper",
    器械: "machine",
    影像: "photo",
    饰品: "jewel",
  };
  return shapes[format] ?? "single";
}

interface CandidateContent extends LotContent {
  category: string;
  source: string;
}

interface ItemCandidateRow {
  name: string;
  category: string;
  rarity: LotContent["rarity"];
  quality: ItemQuality;
  format: ItemFormat;
  width: number;
  height: number;
  value: number;
  imageUrl?: string;
  referencePrice?: number;
  recyclePrice?: number;
  source: string;
  confirmed: boolean;
}

const CANDIDATE_RARITIES: Array<LotContent["rarity"]> = ["普通", "精良", "稀有", "史诗"];

const CANDIDATE_BASE_VALUE: Record<LotContent["rarity"], number> = {
  普通: 260,
  精良: 820,
  稀有: 2300,
  史诗: 6200,
};

const CANDIDATE_QUALITY_MULTIPLIER: Record<ItemQuality, number> = {
  残损: 0.46,
  普通: 0.82,
  良好: 1,
  精品: 1.32,
  孤品: 1.78,
};

const CANDIDATE_FORMAT_MULTIPLIER: Record<ItemFormat, number> = {
  单件: 1,
  套装: 1.28,
  箱装: 0.92,
  票据: 0.86,
  器械: 1.08,
  影像: 1.12,
  饰品: 1.22,
};

const PROCEDURAL_CANDIDATE_NAMES_BY_CATEGORY: Record<string, string[]> = {
  仓库杂货: ["封口纸箱", "旧工具包", "防潮收纳盒", "散件木匣", "标签麻袋"],
  潮玩: ["未拆展示盒", "联名空箱", "小比例摆件", "成套盲盒", "限定立牌"],
  古董: ["木质长盒", "绒布包件", "旧票据夹", "瓷片样本", "手写目录"],
  艺术品: ["画筒", "签名相框", "小型雕塑", "装裱纸袋", "展览册"],
  机械设备: ["配件箱", "金属仪器", "测量工具", "旧零件盘", "维修手册"],
  珠宝: ["丝绒首饰盒", "戒托样本", "银链包", "鉴定卡夹", "散珠袋"],
  老物件: ["旧皮套", "胶片盒", "纪念徽章", "编号纸袋", "木制小箱"],
};

function renderItemCandidatePanel(lot: NonNullable<GameState["currentLot"]>): string {
  if (!inspectedItemId || state.phase === "reveal") {
    return "";
  }
  const item = lot.contents.find((candidate) => candidate.id === inspectedItemId);
  if (!item) {
    return "";
  }
  const view = itemIntelView(item, state.warehouseScanMode, false);
  if (!view.shapeKnown) {
    return "";
  }
  const rows = itemCandidateRows(lot, item, view);
  const qualityLabel = view.qualityKnown ? `${item.quality ?? "普通"}品质` : "品质未定";
  const identityLabel = view.identityKnown ? "本体已确认" : visibleItemLabel(item.format ?? "单件");
  return `
    <div class="inspector-layer" aria-label="possible item inspector">
      <button class="inspector-scrim" data-close-inspector="true" type="button" aria-label="关闭候选藏品"></button>
      <aside class="item-inspector" role="dialog" aria-modal="true">
        <div class="float-head">
          <div>
            <strong>可能藏品</strong>
            <p class="tiny muted">${itemSizeLabel(item)} · ${identityLabel} · ${qualityLabel}</p>
          </div>
          <button class="icon-button" data-close-inspector="true" type="button">×</button>
        </div>
        <div class="candidate-list">
          ${
            rows.length === 0
              ? `<div class="empty-state">这个条件下没有候选。</div>`
              : rows.map((row) => renderCandidateRow(row)).join("")
          }
        </div>
      </aside>
    </div>
  `;
}

function renderCandidateRow(row: ItemCandidateRow): string {
  const marketReference = marketReferencePrice(
    {
      name: row.name,
      category: row.category,
      quality: row.quality,
      format: row.format,
      width: row.width,
      height: row.height,
    },
    row.referencePrice ?? row.value,
  );
  return `
    <div class="candidate-row ${row.confirmed ? "confirmed" : ""}">
      ${renderItemThumb(row.imageUrl, row.format, row.name)}
      <div>
        <strong>${row.name}</strong>
        <span>${row.rarity} · ${row.quality} · ${row.format} · ${row.source}</span>
        <span>参考 ${money(marketReference.value)}${marketReference.source === "market" ? " 交易行" : ""}${row.recyclePrice !== undefined ? ` · 回收 ${money(row.recyclePrice)}` : ""}</span>
      </div>
      <em>${money(row.value)}</em>
    </div>
  `;
}

function renderItemThumb(imageUrl: string | undefined, format: ItemFormat | undefined, name: string): string {
  if (imageUrl) {
    return `<span class="item-thumb image-thumb"><img src="${imageUrl}" alt="${name}" loading="lazy" /></span>`;
  }
  return `<span class="item-thumb"><span class="slot-shape ${slotShape(format ?? "单件")}"></span></span>`;
}

function itemCandidateRows(
  lot: NonNullable<GameState["currentLot"]>,
  item: WarehouseItem,
  view: ItemIntelView,
): ItemCandidateRow[] {
  const area = item.width * item.height;
  const format = item.format ?? "单件";
  const quality = item.quality ?? "普通";
  if (view.identityKnown) {
    return [
      {
        name: item.name,
        category: lot.category,
        rarity: item.rarity,
        quality,
        format,
        width: item.width,
        height: item.height,
        value: item.value,
        imageUrl: item.imageUrl,
        referencePrice: item.referencePrice ?? item.value,
        recyclePrice: item.recyclePrice,
        source: "已确认",
        confirmed: true,
      },
    ];
  }

  const buildRows = (matchFormat: boolean): ItemCandidateRow[] => {
    const rows = candidateContentsForLot(lot).flatMap((content) => {
      const candidateFormat = content.format ?? inferCandidateFormat(content.name, content.category);
      if (matchFormat && candidateFormat !== format) {
        return [];
      }
      if (
        content.width !== undefined &&
        content.height !== undefined &&
        (content.width !== item.width || content.height !== item.height)
      ) {
        return [];
      }
      const possibleQualities = content.quality ? [content.quality] : candidateQualities(content.rarity);
      const qualities = view.qualityKnown
        ? possibleQualities.filter((candidateQuality) => candidateQuality === quality)
        : possibleQualities;
      return qualities.map((candidateQuality) => {
        const width = content.width ?? item.width;
        const height = content.height ?? item.height;
        const fallbackValue = estimateCandidateValue(content, area, candidateQuality, candidateFormat);
        return {
          name: content.name,
          category: content.category,
          rarity: content.rarity,
          quality: candidateQuality,
          format: candidateFormat,
          width,
          height,
          value: marketReferencePrice(
            {
              name: content.name,
              category: content.category,
              quality: candidateQuality,
              format: candidateFormat,
              width,
              height,
            },
            fallbackValue,
          ).value,
          imageUrl: content.imageUrl,
          referencePrice: content.referencePrice,
          recyclePrice: content.recyclePrice,
          source: content.source,
          confirmed: false,
        };
      });
    });
    return uniqueCandidateRows(rows).sort(
      (a, b) => b.value - a.value || b.rarity.localeCompare(a.rarity, "zh-CN") || a.name.localeCompare(b.name, "zh-CN"),
    );
  };

  const formatMatched = buildRows(true);
  return formatMatched.length > 0 ? formatMatched : buildRows(false);
}

function candidateContentsForLot(lot: NonNullable<GameState["currentLot"]>): CandidateContent[] {
  const catalogCandidates = itemCatalog
    .filter((item) => item.category === lot.category)
    .map((item) => ({
      ...catalogItemToLotContent(item),
      category: item.category,
      source: "藏品目录",
    }));
  const templateCandidates = lotTemplates
    .filter((template) => template.category === lot.category)
    .flatMap((template) =>
      template.contents.map((content) => ({
        ...content,
        category: template.category,
        source: template.name,
      })),
    );
  const proceduralCandidates = (PROCEDURAL_CANDIDATE_NAMES_BY_CATEGORY[lot.category] ?? PROCEDURAL_CANDIDATE_NAMES_BY_CATEGORY["仓库杂货"])
    .flatMap((name) =>
      CANDIDATE_RARITIES.map((rarity) => ({
        name,
        value: CANDIDATE_BASE_VALUE[rarity],
        rarity,
        category: lot.category,
        source: "随机补货池",
      })),
    );
  return uniqueCandidateContents([...catalogCandidates, ...templateCandidates, ...proceduralCandidates]);
}

function uniqueCandidateContents(contents: CandidateContent[]): CandidateContent[] {
  const byKey = new Map<string, CandidateContent>();
  contents.forEach((content) => {
    const format = content.format ?? inferCandidateFormat(content.name, content.category);
    const key = `${content.name}:${content.rarity}:${format}:${content.width ?? "any"}x${content.height ?? "any"}:${content.quality ?? "any"}`;
    const existing = byKey.get(key);
    if (!existing || existing.value < content.value) {
      byKey.set(key, content);
    }
  });
  return [...byKey.values()];
}

function uniqueCandidateRows(rows: ItemCandidateRow[]): ItemCandidateRow[] {
  const byKey = new Map<string, ItemCandidateRow>();
  rows.forEach((row) => {
    const key = `${row.name}:${row.quality}:${row.format}:${row.referencePrice ?? "formula"}`;
    const existing = byKey.get(key);
    if (!existing || existing.value < row.value) {
      byKey.set(key, row);
    }
  });
  return [...byKey.values()];
}

function candidateQualities(rarity: LotContent["rarity"]): ItemQuality[] {
  const pools: Record<LotContent["rarity"], ItemQuality[]> = {
    普通: ["残损", "普通"],
    精良: ["普通", "良好"],
    稀有: ["良好", "精品"],
    史诗: ["精品", "孤品"],
  };
  return pools[rarity];
}

function estimateCandidateValue(
  content: CandidateContent,
  area: number,
  quality: ItemQuality,
  format: ItemFormat,
): number {
  if (content.referencePrice !== undefined) {
    return visiblePriceStep(content.referencePrice);
  }
  const venue = venues.find((item) => item.id === state.selectedVenueId);
  const venueMultiplier = 1 + (venue?.highValueBias ?? 0) * 0.18;
  const areaMultiplier = 0.55 + area * 0.34;
  return visiblePriceStep(
    content.value *
      venueMultiplier *
      areaMultiplier *
      CANDIDATE_QUALITY_MULTIPLIER[quality] *
      CANDIDATE_FORMAT_MULTIPLIER[format],
  );
}

function inferCandidateFormat(name: string, category: string): ItemFormat {
  if (/套|六件|系列/.test(name)) return "套装";
  if (/箱|柜|货架/.test(name)) return "箱装";
  if (/票据|卡|海报|牌|编号|手册|目录/.test(name)) return "票据";
  if (/相机|主机|工具|机芯|设备|键盘|扳手|千分尺|仪器|零件/.test(name)) return "器械";
  if (/照片|底片|胶卷|手稿|水彩|画筒|相框/.test(name)) return "影像";
  if (/胸针|项链|珠宝|首饰|戒托|银链|散珠/.test(name) || category === "珠宝") return "饰品";
  return "单件";
}

function renderPlayers(showAssets: boolean): string {
  if (!showAssets) {
    return `
      <div class="panel-title">
        <h3>牌桌玩家</h3>
        <span class="tiny muted">本仓竞拍状态</span>
      </div>
      <table class="players-table">
        <thead>
          <tr>
            <th>玩家</th>
            <th>报价</th>
            <th>动作</th>
          </tr>
        </thead>
        <tbody>
          ${state.players.map((player) => playerAuctionRow(player)).join("")}
        </tbody>
      </table>
    `;
  }

  return `
    <div class="panel-title">
      <h3>牌桌状态</h3>
      <span class="tiny muted">资产含已拍藏品真值</span>
    </div>
    <table class="players-table">
      <thead>
        <tr>
          <th>玩家</th>
          <th>现金</th>
          <th>资产</th>
          <th>动作</th>
        </tr>
      </thead>
      <tbody>
        ${state.players.map((player) => playerAssetRow(player)).join("")}
      </tbody>
    </table>
  `;
}

function renderPhaseControl(): string {
  if (state.phase === "intel") {
    if (actionPanel === "tool") {
      return `
        <div class="float-card tool-card">
          <div class="float-head">
            <strong>道具</strong>
            <button class="icon-button" data-panel="main" type="button">×</button>
          </div>
          <p class="muted tiny">每回合可使用 1 个道具；本场携带 ${matchToolLoadout.length}/${matchInitialToolCount}，使用不扣次数。</p>
          <div class="tool-list">
            ${renderIntelTools()}
          </div>
        </div>
      `;
    }
    return `
      <div class="float-card mini-card">
        <button class="float-choice" data-panel="tool" type="button">
          <strong>道具</strong>
          <span>揭示仓库</span>
        </button>
        <button class="float-choice primary-choice" data-action="save" type="button">
          <strong>出价</strong>
          <span>进入拍卖</span>
        </button>
      </div>
    `;
  }

  if (state.phase === "bid") {
    const human = humanPlayer(state);
    const multiplier = currentBidMultiplier(state);
    const finalStep = isFinalBidStep(state);
    const estimate = state.currentLot
      ? visiblePriceEstimate(state.currentLot, state.warehouseScanMode, false)
      : null;
    const visibleAsk = estimate
      ? visibleBidAsk(estimate.value, multiplier, finalStep, currentBidThreshold(state))
      : 0;
    if (actionPanel !== "bid") {
      return `
        <div class="float-card mini-card">
          <button class="float-choice" disabled type="button">
            <strong>道具</strong>
            <span>已锁定</span>
          </button>
          <button class="float-choice primary-choice" data-panel="bid" type="button">
            <strong>出价</strong>
            <span>${multiplier.toFixed(1)}x 档</span>
          </button>
        </div>
      `;
    }
    return `
      <div class="float-card calc-card">
        <div class="float-head">
          <strong>出价</strong>
          <button class="icon-button" data-panel="main" type="button">×</button>
        </div>
        <div class="calc-meta">
          <span>${multiplier.toFixed(1)}x</span>
          <span>${finalStep ? `底 ${money(visibleAsk)}` : `估 ${money(visibleAsk)}`}</span>
        </div>
        ${renderBidLadder()}
        <form id="bid-form" class="calc-form">
          <input class="calc-display" id="bid-input" type="number" min="0" step="100" value="${suggestBid(state)}" />
          <div class="calc-pad">
            ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((number) => `<button type="button" data-digit="${number}">${number}</button>`).join("")}
            <button type="button" data-clear="true">清</button>
            <button type="button" data-digit="0">0</button>
            <button type="button" data-backspace="true">⌫</button>
          </div>
          <div class="calc-actions">
            <button class="ghost-button" type="button" id="pass-bid">观望</button>
            <button class="primary-button" type="submit">报价</button>
          </div>
        </form>
      </div>
    `;
  }

  if (state.phase === "reveal") {
    const record = state.records[state.records.length - 1];
    const winner = state.players.find((player) => player.id === state.winnerId);
    const lot = state.currentLot;
    const reveal = lot ? getRevealSnapshot(lot, true) : { visibleCount: 0, activeIndex: -1, complete: true };
    if (lot && !reveal.complete) {
      const total = lot.contents.length;
      return `
        <div class="float-card reveal-mini reveal-running" data-reveal-skip="true">
          <strong>开箱中</strong>
          <span>${Math.min(reveal.visibleCount + 1, total)}/${total}</span>
          <div class="reveal-track" aria-hidden="true">
            <span style="width:${(Math.min(reveal.visibleCount + 1, total) / total) * 100}%"></span>
          </div>
          <button class="ghost-button" type="button">跳过</button>
        </div>
      `;
    }
    return `
      <div class="float-card reveal-mini">
        <strong>开箱结算</strong>
        <span>${winner?.name ?? "流拍"}${winner ? ` · ${record.bidMultiplier.toFixed(1)}x` : ""}</span>
        <button class="primary-button" id="next-round">${state.roundIndex + 1 >= state.totalRounds ? "查看总结" : "下一轮"}</button>
      </div>
    `;
  }

  return "";
}

function renderIntelTools(): string {
  const carriedTools = intelTools.filter((tool) => matchToolCount(tool.id) > 0);
  if (carriedTools.length === 0) {
    return `<div class="empty-state">本场没有携带可用道具。</div>`;
  }
  return carriedTools
    .map((tool) => {
      const count = matchToolCount(tool.id);
      return `
        <button class="phase-button tool-option" data-action="${tool.id}">
          <strong>${tool.name}<span>${tool.category}</span></strong>
          <span>${tool.abilityText}</span>
          <span>已携带 x${count} · 本回合可用</span>
        </button>
      `;
    })
    .join("");
}

function renderNotes(): string {
  return `
    <div class="panel-title">
      <h3>情报记录</h3>
      <span class="tiny muted">只在本局保存</span>
    </div>
    <ul class="log-list">
      ${state.notes.map((note) => `<li>${note}</li>`).join("")}
      ${state.messages.map((message) => `<li>${message}</li>`).join("")}
    </ul>
  `;
}

function bindMatchEvents(): void {
  document.querySelectorAll<HTMLElement>("[data-inspect-item-id]").forEach((element) => {
    const openInspector = () => {
      inspectedItemId = element.dataset.inspectItemId ?? null;
      render();
    };
    element.addEventListener("click", (event) => {
      event.stopPropagation();
      openInspector();
    });
    element.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        openInspector();
      }
    });
  });

  document.querySelectorAll<HTMLElement>("[data-close-inspector]").forEach((element) => {
    element.addEventListener("click", () => {
      inspectedItemId = null;
      render();
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-panel]").forEach((button) => {
    button.addEventListener("click", () => {
      actionPanel = button.dataset.panel as typeof actionPanel;
      render();
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-action]").forEach((button) => {
    button.addEventListener("click", () => {
      void handleIntelAction(button.dataset.action as IntelAction);
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-digit]").forEach((button) => {
    button.addEventListener("click", () => {
      const input = document.querySelector<HTMLInputElement>("#bid-input");
      if (!input) return;
      input.value = `${input.value}${button.dataset.digit ?? ""}`.replace(/^0+(?=\d)/, "");
    });
  });

  document.querySelector<HTMLButtonElement>("[data-clear]")?.addEventListener("click", () => {
    const input = document.querySelector<HTMLInputElement>("#bid-input");
    if (input) input.value = "";
  });

  document.querySelector<HTMLButtonElement>("[data-backspace]")?.addEventListener("click", () => {
    const input = document.querySelector<HTMLInputElement>("#bid-input");
    if (input) input.value = input.value.slice(0, -1);
  });

  document.querySelector<HTMLFormElement>("#bid-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const value = Number(document.querySelector<HTMLInputElement>("#bid-input")?.value ?? 0);
    state = submitBid(state, value);
    inspectedItemId = null;
    actionPanel = state.phase === "bid" ? "bid" : "main";
    render();
  });

  document.querySelector<HTMLButtonElement>("#pass-bid")?.addEventListener("click", () => {
    state = submitBid(state, 0);
    inspectedItemId = null;
    actionPanel = state.phase === "bid" ? "bid" : "main";
    render();
  });

  document.querySelectorAll<HTMLElement>("[data-reveal-skip]").forEach((element) => {
    element.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      skipRevealAnimation();
    });
  });

  document.querySelector<HTMLButtonElement>("#next-round")?.addEventListener("click", () => {
    state = nextRound(state);
    inspectedItemId = null;
    actionPanel = "main";
    render();
  });
}

async function handleIntelAction(action: IntelAction): Promise<void> {
  if (isInventoryToolAction(action)) {
    if (matchToolCount(action) <= 0) {
      state = {
        ...state,
        messages: ["这个道具没有带进本场。", ...state.messages].slice(0, 16),
      };
      actionPanel = "tool";
      render();
      return;
    }
  }
  const targetId = document.querySelector<HTMLSelectElement>("#target-player")?.value;
  state = performIntelAction(state, action, targetId);
  actionPanel = action === "save" ? "bid" : "main";
  await refreshMeta();
  render();
}

function isInventoryToolAction(action: IntelAction): action is ToolId {
  return intelTools.some((tool) => tool.id === action);
}

function syncRevealAnimation(): void {
  const lot = state.currentLot;
  if (state.phase !== "reveal" || !lot) {
    resetRevealAnimation();
    return;
  }

  const key = revealKey(lot);
  if (revealState.key !== key) {
    resetRevealAnimation();
    revealState = {
      key,
      visibleCount: 0,
      activeIndex: lot.contents.length > 0 ? 0 : -1,
      skipped: false,
      timer: null,
    };
    if (lot.contents[0]) {
      playRevealSound(lot.contents[0]);
      queueRevealAdvance(lot.contents[0]);
    }
    return;
  }

  if (revealState.visibleCount >= lot.contents.length) {
    clearRevealTimer();
    revealState.activeIndex = -1;
    return;
  }

  if (revealState.timer === null && revealState.activeIndex >= 0) {
    queueRevealAdvance(lot.contents[revealState.activeIndex]);
  }
}

function queueRevealAdvance(item: WarehouseItem): void {
  clearRevealTimer();
  revealState.timer = window.setTimeout(() => {
    advanceRevealAnimation();
  }, isRedRevealItem(item) ? 1900 : 850);
}

function advanceRevealAnimation(): void {
  revealState.timer = null;
  const lot = state.currentLot;
  if (state.phase !== "reveal" || !lot || revealState.key !== revealKey(lot)) {
    resetRevealAnimation();
    return;
  }

  revealState.visibleCount = Math.min(revealState.visibleCount + 1, lot.contents.length);
  if (revealState.visibleCount >= lot.contents.length) {
    revealState.activeIndex = -1;
    render();
    return;
  }

  revealState.activeIndex = revealState.visibleCount;
  const nextItem = lot.contents[revealState.activeIndex];
  if (nextItem) {
    playRevealSound(nextItem);
    queueRevealAdvance(nextItem);
  }
  render();
}

function skipRevealAnimation(): void {
  const lot = state.currentLot;
  if (state.phase !== "reveal" || !lot) {
    return;
  }
  clearRevealTimer();
  revealState = {
    key: revealKey(lot),
    visibleCount: lot.contents.length,
    activeIndex: -1,
    skipped: true,
    timer: null,
  };
  render();
}

function resetRevealAnimation(): void {
  clearRevealTimer();
  revealState = {
    key: "",
    visibleCount: 0,
    activeIndex: -1,
    skipped: false,
    timer: null,
  };
}

function clearRevealTimer(): void {
  if (revealState.timer !== null) {
    window.clearTimeout(revealState.timer);
    revealState.timer = null;
  }
}

function playRevealSound(item: WarehouseItem): void {
  const context = getAudioContext();
  if (!context) {
    return;
  }
  void context.resume();

  if (isRedRevealItem(item)) {
    playRedRevealSound(context);
    return;
  }
  playNormalRevealSound(context);
}

function getAudioContext(): AudioContext | null {
  if (audioContext) {
    return audioContext;
  }
  try {
    audioContext = new AudioContext();
    return audioContext;
  } catch {
    return null;
  }
}

function playNormalRevealSound(context: AudioContext): void {
  const start = context.currentTime + 0.01;
  const gain = context.createGain();
  const tone = context.createOscillator();
  tone.type = "triangle";
  tone.frequency.setValueAtTime(820, start);
  tone.frequency.exponentialRampToValueAtTime(1180, start + 0.08);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(0.045, start + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.12);
  tone.connect(gain).connect(context.destination);
  tone.start(start);
  tone.stop(start + 0.14);
}

function playRedRevealSound(context: AudioContext): void {
  const start = context.currentTime + 0.01;
  const gain = context.createGain();
  const low = context.createOscillator();
  const high = context.createOscillator();
  low.type = "sawtooth";
  high.type = "triangle";
  low.frequency.setValueAtTime(170, start);
  low.frequency.exponentialRampToValueAtTime(95, start + 0.38);
  high.frequency.setValueAtTime(520, start + 0.05);
  high.frequency.exponentialRampToValueAtTime(760, start + 0.32);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(0.075, start + 0.04);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.48);
  low.connect(gain);
  high.connect(gain);
  gain.connect(context.destination);
  low.start(start);
  high.start(start + 0.05);
  low.stop(start + 0.52);
  high.stop(start + 0.5);
}

function roleCard(roleId: RoleId): string {
  const role = roles.find((item) => item.id === roleId);
  if (!role) {
    return "";
  }
  const selected = state.selectedRoleId === roleId ? "selected" : "";
  return `
    <article class="repeated-card role-card ${selected}" data-role-id="${role.id}">
      <h3>${role.name}</h3>
      <p><strong>${role.abilityName}</strong>：${role.abilityText}</p>
      <p>${role.playstyle}</p>
      <div class="tag-row"><span class="tag">${selected ? "已选择" : "可选择"}</span></div>
    </article>
  `;
}

function modeCard(mode: AuctionMode, title: string, detail: string): string {
  const selected = state.selectedAuctionMode === mode ? "selected" : "";
  return `
    <article class="repeated-card mode-card ${selected}" data-mode="${mode}">
      <strong>${title}</strong>
      <span>${detail}</span>
      <em>${selected ? "当前桌型" : "点击选择"}</em>
    </article>
  `;
}

function venueCard(venueId: VenueId): string {
  const venue = venues.find((item) => item.id === venueId);
  if (!venue) {
    return "";
  }
  const selected = state.selectedVenueId === venue.id ? "selected" : "";
  const format = venue.matchFormat === "eight-run" ? "八仓练习" : "单仓结算";
  const locked = venue.status !== "available";
  return `
    <article class="repeated-card venue-card ${selected} ${locked ? "locked" : ""}" data-venue-id="${venue.id}">
      <div class="venue-card-head">
        <h3>${venue.name}</h3>
        <span class="tag ${locked ? "warn" : ""}">${locked ? "资产不足" : format}</span>
      </div>
      <p>${venue.description}</p>
      <div class="tag-row">
        <span class="tag">资产 ${money(venue.minCash)}</span>
        <span class="tag">报名 ${money(venue.entryFee)}</span>
        <span class="tag">入桌 ${money(venue.tableStake)}</span>
        <span class="tag">资金 ${money(venue.startingCash)}</span>
        <span class="tag">${venue.sizeLabel}</span>
      </div>
    </article>
  `;
}

function playerAssetRow(player: PlayerState): string {
  return `
    <tr>
      <td>
        <span class="player-name">
          <strong>${player.name}</strong>
          <span class="tiny muted">${roleNames[player.roleId]} · ${player.inventory.length} 件</span>
        </span>
      </td>
      <td>${money(player.cash)}</td>
      <td>${money(playerNetWorth(player))}</td>
      <td>${player.lastIntel}</td>
    </tr>
  `;
}

function playerAuctionRow(player: PlayerState): string {
  return `
    <tr>
      <td>
        <span class="player-name">
          <strong>${player.name}</strong>
          <span class="tiny muted">${roleNames[player.roleId]}</span>
        </span>
      </td>
      <td>${playerBidText(player)}</td>
      <td>${player.lastIntel}</td>
    </tr>
  `;
}

function playerBidText(player: PlayerState): string {
  const snapshotBid = state.lastBidSnapshot?.bids[player.id];
  const bid = snapshotBid ?? player.lastBid;
  if (bid === undefined || bid === null) {
    return state.phase === "bid" ? "等待" : "未报价";
  }
  return bid > 0 ? money(bid) : "观望";
}

function phaseLabel(phase: GameState["phase"]): string {
  const labels: Record<GameState["phase"], string> = {
    setup: "大厅",
    intel: "情报阶段",
    bid: "倍率拍卖",
    reveal: "开箱阶段",
    finished: "结算",
  };
  return labels[phase];
}

function modeLabel(mode: AuctionMode): string {
  return mode === "open" ? "明价场" : "暗价场";
}

function modeDetail(mode: AuctionMode): string {
  return mode === "open"
    ? "明价场公开所有报价。达到当前倍率即可拍，没人达到会降档。"
    : "暗价场提交后回传所有报价。达到当前倍率即可拍，没人达到会降档。";
}

function renderBidLadder(): string {
  return `
    <div class="bid-ladder">
      ${AUCTION_MULTIPLIERS.map((multiplier, index) => {
        const active = index === state.currentBidStepIndex ? "active" : "";
        const done = index < state.currentBidStepIndex ? "done" : "";
        return `<span class="${active} ${done}">${multiplier.toFixed(1)}x</span>`;
      }).join("")}
    </div>
  `;
}

function bidSnapshotRanks(snapshot: BidSnapshot): Array<{
  player: PlayerState;
  bid: number;
  rank: number;
  qualified: boolean;
}> {
  const qualifiedIds = new Set(snapshot.qualifiedIds);
  return state.players
    .map((player) => ({
      player,
      bid: snapshot.bids[player.id] ?? 0,
      rank: 0,
      qualified: qualifiedIds.has(player.id),
    }))
    .sort((a, b) => b.bid - a.bid)
    .map((entry, index) => ({ ...entry, rank: index + 1 }));
}

function renderBidQuoteTicker(snapshot: BidSnapshot): string {
  const rows = bidSnapshotRanks(snapshot);
  const winner = snapshot.winnerId
    ? state.players.find((player) => player.id === snapshot.winnerId)
    : null;
  const nextMultiplier = AUCTION_MULTIPLIERS[snapshot.stepIndex + 1];
  const status = snapshot.settled
    ? winner
      ? `${winner.name} 中标 · ${snapshot.bidMultiplier.toFixed(1)}x`
      : "流拍"
    : `无人过线 · 降至 ${nextMultiplier?.toFixed(1) ?? "1.0"}x`;
  return `
    <div class="quote-ticker" aria-label="bid quote ticker">
      <div class="quote-head">
        <strong>报价回传</strong>
        <span>${status}</span>
      </div>
      <div class="quote-rows">
        ${rows
          .map(
            (entry, index) => `
              <div class="quote-row ${entry.player.isHuman ? "human" : ""} ${entry.qualified ? "qualified" : ""}" style="--quote-delay:${index * 90}ms">
                <span>#${entry.rank}</span>
                <strong>${entry.player.name}</strong>
                <em>${entry.bid > 0 ? money(entry.bid) : "观望"}</em>
                <small>${entry.qualified ? "过线" : entry.bid > 0 ? "未过线" : "未报价"}</small>
              </div>
            `,
          )
          .join("")}
      </div>
    </div>
  `;
}

function bidRanks(record: AuctionRecord): Array<{
  player: PlayerState;
  bid: number;
  rank: number;
}> {
  return state.players
    .map((player) => ({
      player,
      bid: record.bids[player.id] ?? 0,
      rank: 0,
    }))
    .sort((a, b) => b.bid - a.bid)
    .map((entry, index) => ({ ...entry, rank: index + 1 }));
}

function renderBidBoard(record: AuctionRecord): string {
  const rows = bidRanks(record);
  return `
    <div class="bid-board">
      <div class="panel-title">
        <h3>本轮报价</h3>
        <span class="tiny muted">${state.selectedAuctionMode === "open" ? "明价公开" : "暗标回传"}</span>
      </div>
      ${rows
        .map((entry) => {
          const amount = entry.bid <= 0 ? "观望" : money(entry.bid);
          return `
            <div class="bid-row">
              <span>#${entry.rank}</span>
              <strong>${entry.player.name}</strong>
              <span>${amount}</span>
            </div>
          `;
        })
        .join("")}
    </div>
  `;
}

function recordRow(record: AuctionRecord): string {
  const winner = state.players.find((player) => player.id === record.winnerId);
  const humanRank = bidRanks(record).find((entry) => entry.player.id === "p1")?.rank ?? 1;
  const humanWon = record.winnerId === "p1";
  if (state.selectedAuctionMode === "open") {
    return `
      <div class="record-row">
        <span>#${record.round}</span>
        <span>${record.lotName}<br /><span class="tiny muted">${record.bidMultiplier.toFixed(1)}x 档 · 赢家：${winner?.name ?? "流拍"} · 你出价 ${money(record.bids.p1 ?? 0)}</span></span>
        <span>${record.winnerId ? money(record.winningBid) : "流拍"}</span>
        <span>${money(record.trueValue)}</span>
        <span class="${record.profit < 0 ? "muted" : ""}">${record.winnerId ? money(record.profit) : "无"}</span>
      </div>
    `;
  }
  return `
    <div class="record-row">
      <span>#${record.round}</span>
      <span>${record.lotName}<br /><span class="tiny muted">${record.bidMultiplier.toFixed(1)}x 档 · 赢家：${winner?.name ?? "流拍"} · 你出价 ${money(record.bids.p1 ?? 0)}</span></span>
      <span>第 ${humanRank} 名</span>
      <span>${money(record.trueValue)}</span>
      <span class="${humanWon && record.profit < 0 ? "muted" : ""}">${humanWon ? money(record.profit) : record.winnerId ? "未中标" : "流拍"}</span>
    </div>
  `;
}

function suggestBid(current: GameState): number {
  const lot = current.currentLot;
  if (!lot) {
    return 0;
  }
  const estimate = visiblePriceEstimate(lot, current.warehouseScanMode, false);
  return visibleBidAsk(
    estimate.value,
    currentBidMultiplier(current),
    isFinalBidStep(current),
    currentBidThreshold(current),
  );
}

function topbar(title: string, subtitle: string): string {
  return `
    <header class="topbar">
      <div class="brand">
        <h1 class="brand-title">${title}</h1>
        <p class="brand-subtitle">${subtitle}</p>
      </div>
      <div class="top-actions">
        <span class="tag">单机雏形</span>
        <span class="tag">局外系统已接入</span>
      </div>
    </header>
  `;
}
