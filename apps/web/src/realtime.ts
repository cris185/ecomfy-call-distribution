import { io, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, ServerToClientEvents, SocketAuth } from '@ecomfy/shared';
import { API_URL } from './api';

export type AppSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

export const connectSocket = (auth: SocketAuth): AppSocket => io(API_URL, { auth, transports: ['websocket'] });
