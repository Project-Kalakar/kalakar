import type { OrderContract } from '@kalakar/contracts';
import { addresses, retireAddress, saveAddress } from './addresses.js';
import {
  addToCart,
  cart,
  guestAdd,
  guestCart,
  guestRemove,
  mergeGuestCart,
  removeFromCart,
} from './carts.js';
import { order, orders, placeOrder } from './checkout.js';
import type { OrderDeps } from './deps.js';
import { abandonPayment, payOrder } from './payments.js';
import { requestReturn } from './returns.js';
import { quote } from './quote.js';

/** SVC-09's answers to the buyer site (decision 0093). */
export function orderContract(deps: OrderDeps): OrderContract {
  return {
    saveAddress: (caller, input) => saveAddress(deps, caller, input),
    addresses: (caller) => addresses(deps, caller),
    retireAddress: (caller, address) => retireAddress(deps, caller, address),
    cart: (caller) => cart(deps, caller),
    addToCart: (caller, listing) => addToCart(deps, caller, listing),
    removeFromCart: (caller, piece) => removeFromCart(deps, caller, piece),
    mergeGuestCart: (caller, input) => mergeGuestCart(deps, caller, input),
    guestAdd: (input) => guestAdd(deps, input),
    guestRemove: (input) => guestRemove(deps, input),
    guestCart: (id, listings, view) => guestCart(deps, id, listings, view),
    placeOrder: (caller, input) => placeOrder(deps, caller, input),
    orders: (caller) => orders(deps, caller),
    order: (caller, ref) => order(deps, caller, ref),
    quote: (input) => quote(deps, input),
    pay: (caller, ref) => payOrder(deps, caller, ref),
    abandonPayment: (caller, ref) => abandonPayment(deps, caller, ref),
    requestReturn: (caller, input) => requestReturn(deps, caller, input),
  };
}
