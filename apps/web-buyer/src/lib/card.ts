import type { BuyerCard } from '@kalakar/contracts/buyer';
import { month, rupees } from './format';

/** What a card says of its price: the price, or when it found a home (README §7, Piece Card). */
export function priceLine(
  card: Pick<BuyerCard, 'availability' | 'priceRupees' | 'soldAt'>,
): string {
  if (card.availability === 'sold') return `Found a home · ${month(card.soldAt)}`;
  return card.priceRupees === null ? '' : rupees(card.priceRupees);
}

export function makerLine(card: Pick<BuyerCard, 'maker'>): string {
  if (card.maker === null) return 'Maker not shown';
  return card.maker.village === null
    ? card.maker.name
    : `${card.maker.name} · ${card.maker.village}`;
}

export const badgeOf = (card: Pick<BuyerCard, 'availability'>): string =>
  card.availability === 'sold'
    ? 'Found a home'
    : card.availability === 'reserved'
      ? 'Reserved'
      : 'One of one';

