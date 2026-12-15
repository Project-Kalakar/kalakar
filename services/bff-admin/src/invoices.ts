import { PAYMENT_DESK, type ContractResolver, type InvoiceView } from '@kalakar/contracts';
import { operation, staffCaller, type Route } from './operation.js';

// The invoice register in the console (decision 0082): SVC-10's invoices and credit notes, money and
// serials as decimal text, which a JSON number cannot always hold.
export const invoiceOut = (invoice: InvoiceView) => ({
  ...invoice,
  serial: invoice.serial.toString(),
  grossMinor: invoice.grossMinor.toString(),
  taxMinor: invoice.taxMinor.toString(),
  netMinor: invoice.netMinor.toString(),
  lines: invoice.lines.map((line) => ({
    ...line,
    grossMinor: line.grossMinor.toString(),
    taxMinor: line.taxMinor.toString(),
    netMinor: line.netMinor.toString(),
  })),
  issuedAt: invoice.issuedAt.toISOString(),
});

export function invoiceRoutes(contracts: ContractResolver): Route[] {
  const desk = () => contracts.resolve(PAYMENT_DESK);
  return [
    operation('invoices', async ({ series, financialYear, below }, _request, caller) => ({
      body: (
        await desk().listInvoices(staffCaller(caller), {
          series,
          financialYear,
          below: below === null ? null : BigInt(below),
        })
      ).map(invoiceOut),
    })),
    operation('invoice', async ({ invoice }, _request, caller) => ({
      body: invoiceOut(await desk().viewInvoice(staffCaller(caller), invoice)),
    })),
    operation('issueInvoice', async (input, _request, caller) => ({
      body: invoiceOut(
        await desk().issueInvoice(staffCaller(caller), {
          ...input,
          lines: input.lines.map((line) => ({ ...line, grossMinor: BigInt(line.grossMinor) })),
        }),
      ),
    })),
    operation('creditInvoice', async (input, _request, caller) => ({
      body: invoiceOut(await desk().creditInvoice(staffCaller(caller), input)),
    })),
    operation('gstRates', async (_input, _request, caller) => ({
      body: [...(await desk().gstRates(staffCaller(caller)))],
    })),
  ];
}
