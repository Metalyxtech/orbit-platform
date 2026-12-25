'use client';
import { createContext, useContext, type ReactNode } from 'react';
import { MARKETS, type MarketId } from '../market';

const Current = createContext<MarketId>('india');
export const MarketProvider = ({ id, children }: { id: MarketId; children: ReactNode }) => <Current value={id}>{children}</Current>;
/** The company's country: how money, taxes and phone numbers are written. */
export const useMarket = () => MARKETS[useContext(Current)];
