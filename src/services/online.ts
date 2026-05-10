import type { AuctionMode, GameState, RoleId, VenueId } from "../domain/types";

export interface MatchmakingRequest {
  playerId: string;
  roleId: RoleId;
  venueId: VenueId;
  auctionMode: AuctionMode;
}

export interface RoomSummary {
  roomId: string;
  roomCode: string;
  hostId: string;
  playerIds: string[];
  playerCount: number;
  maxPlayers: number;
  venueId: VenueId;
  auctionMode: AuctionMode;
  status: "waiting" | "playing" | "closed";
  lastActionAt?: number;
}

export interface GameGateway {
  createFriendRoom(request: MatchmakingRequest): Promise<RoomSummary>;
  joinRoom(roomCode: string, request: MatchmakingRequest): Promise<RoomSummary>;
  submitAction(roomId: string, action: string, payload: unknown): Promise<void>;
  subscribe(roomId: string, onState: (state: GameState) => void): () => void;
  listRooms(): Promise<RoomSummary[]>;
}

const ROOMS_KEY = "auction-king-web-rooms-v1";
const ROOM_STATE_KEY_PREFIX = "auction-king-web-room-state-v1:";
const roomListeners = new Map<string, Set<(state: GameState) => void>>();

export class LocalOnlineGateway implements GameGateway {
  async createFriendRoom(request: MatchmakingRequest): Promise<RoomSummary> {
    const rooms = this.readRooms();
    const roomCode = makeUniqueRoomCode(rooms);
    const room: RoomSummary = {
      roomId: `room-${Date.now()}-${roomCode}`,
      roomCode,
      hostId: request.playerId,
      playerIds: [request.playerId],
      playerCount: 1,
      maxPlayers: 4,
      venueId: request.venueId,
      auctionMode: request.auctionMode,
      status: "waiting",
    };
    rooms.unshift(room);
    this.writeRooms(rooms.slice(0, 12));
    return room;
  }

  async joinRoom(roomCode: string, request: MatchmakingRequest): Promise<RoomSummary> {
    const rooms = this.readRooms();
    const room = rooms.find(
      (entry) => entry.roomCode.toUpperCase() === roomCode.trim().toUpperCase(),
    );
    if (!room || room.status !== "waiting") {
      throw new Error("房间不存在或已经开局。");
    }
    if (!room.playerIds.includes(request.playerId)) {
      if (room.playerIds.length >= room.maxPlayers) {
        throw new Error("房间已满。");
      }
      room.playerIds.push(request.playerId);
    }
    room.playerCount = room.playerIds.length;
    this.writeRooms(rooms);
    return room;
  }

  async submitAction(roomId: string, action: string, payload: unknown): Promise<void> {
    const rooms = this.readRooms();
    const room = rooms.find((entry) => entry.roomId === roomId);
    if (!room || room.status === "closed") {
      throw new Error("房间不存在或已经关闭。");
    }
    if (action === "start") {
      room.status = "playing";
    }
    room.lastActionAt = Date.now();
    if (isGameState(payload)) {
      this.writeRoomState(roomId, payload);
      notifyRoomState(roomId, payload);
    }
    this.writeRooms(rooms);
  }

  subscribe(roomId: string, onState: (state: GameState) => void): () => void {
    const listeners = roomListeners.get(roomId) ?? new Set<(state: GameState) => void>();
    listeners.add(onState);
    roomListeners.set(roomId, listeners);
    const current = this.readRoomState(roomId);
    if (current) {
      window.setTimeout(() => onState(current), 0);
    }
    return () => {
      listeners.delete(onState);
      if (listeners.size === 0) {
        roomListeners.delete(roomId);
      }
    };
  }

  async listRooms(): Promise<RoomSummary[]> {
    return this.readRooms();
  }

  private readRooms(): RoomSummary[] {
    const raw = window.localStorage.getItem(ROOMS_KEY);
    if (!raw) {
      return [];
    }
    try {
      const parsed = JSON.parse(raw) as Array<Partial<RoomSummary>>;
      return Array.isArray(parsed)
        ? parsed.map(normalizeRoom).filter((room): room is RoomSummary => Boolean(room))
        : [];
    } catch {
      return [];
    }
  }

  private writeRooms(rooms: RoomSummary[]): void {
    window.localStorage.setItem(ROOMS_KEY, JSON.stringify(rooms));
  }

  private readRoomState(roomId: string): GameState | null {
    const raw = window.localStorage.getItem(`${ROOM_STATE_KEY_PREFIX}${roomId}`);
    if (!raw) {
      return null;
    }
    try {
      const parsed = JSON.parse(raw) as unknown;
      return isGameState(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  private writeRoomState(roomId: string, state: GameState): void {
    window.localStorage.setItem(`${ROOM_STATE_KEY_PREFIX}${roomId}`, JSON.stringify(state));
  }
}

function normalizeRoom(room: Partial<RoomSummary>): RoomSummary | null {
  if (!room.roomCode && !room.roomId) {
    return null;
  }
  const maxPlayers = Number.isFinite(room.maxPlayers)
    ? Math.max(1, Math.floor(room.maxPlayers ?? 4))
    : 4;
  const hostId = room.hostId ?? room.playerIds?.[0] ?? "local-player";
  const playerIds = uniqueIds(
    Array.isArray(room.playerIds) && room.playerIds.length > 0 ? room.playerIds : [hostId],
  ).slice(0, maxPlayers);
  const status =
    room.status === "playing" || room.status === "closed" || room.status === "waiting"
      ? room.status
      : "waiting";
  return {
    roomId: room.roomId ?? `room-${room.roomCode ?? Date.now()}`,
    roomCode: (room.roomCode ?? makeRoomCode()).toUpperCase(),
    hostId,
    playerIds,
    playerCount: playerIds.length,
    maxPlayers,
    venueId: room.venueId ?? "rookie",
    auctionMode: room.auctionMode === "open" ? "open" : "ranked",
    status,
    lastActionAt: Number.isFinite(room.lastActionAt) ? room.lastActionAt : undefined,
  };
}

function uniqueIds(ids: string[]): string[] {
  return [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
}

function makeUniqueRoomCode(rooms: RoomSummary[]): string {
  const existing = new Set(rooms.map((room) => room.roomCode));
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const code = makeRoomCode();
    if (!existing.has(code)) {
      return code;
    }
  }
  return makeRoomCode();
}

function makeRoomCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from({ length: 5 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join("");
}

function notifyRoomState(roomId: string, state: GameState): void {
  roomListeners.get(roomId)?.forEach((listener) => listener(state));
}

function isGameState(value: unknown): value is GameState {
  if (!value || typeof value !== "object") {
    return false;
  }
  const candidate = value as Partial<GameState>;
  return typeof candidate.phase === "string" && Array.isArray(candidate.players);
}
