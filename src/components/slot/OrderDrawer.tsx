/**
 * OrderDrawer — order status drawer.
 *
 * Lists the user's orders, live-tracks them through the batch lifecycle
 * (accumulating -> filled/refunded -> claimed) and offers 1-click claiming.
 */
"use client";

import { toast } from "sonner";
import { CheckCircle2, Clock3, ListOrdered, RotateCcw, ShieldAlert, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { useSlotProgram } from "@/hooks/useSlotProgram";
import { fmtToken, fmtPrice } from "@/lib/slot/format";
import { TOKEN_A, TOKEN_B, type UserOrder } from "@/lib/slot/types";

function StatusChip({ status }: { status: UserOrder["status"] }) {
  const map = {
    accumulating: { icon: Clock3, label: "Accumulating", cls: "bg-zinc-800 text-zinc-300 border-zinc-700" },
    filled: { icon: Sparkles, label: "Ready to claim", cls: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30" },
    claimed: { icon: CheckCircle2, label: "Claimed", cls: "bg-teal-500/10 text-teal-300 border-teal-500/20" },
    refunded: { icon: RotateCcw, label: "Refunded", cls: "bg-amber-500/10 text-amber-300 border-amber-500/20" },
  } as const;
  const { icon: Icon, label, cls } = map[status];
  return (
    <span className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${cls}`}>
      <Icon className="h-3 w-3" />
      {label}
    </span>
  );
}

function OrderCard({
  order,
  onClaim,
}: {
  order: UserOrder;
  onClaim: (id: string) => void;
}) {
  const buy = order.side === "buy";
  const payToken = buy ? TOKEN_A : TOKEN_B;
  const getToken = buy ? TOKEN_B : TOKEN_A;
  const pending = order.status === "accumulating";

  return (
    <div className={`rounded-xl border p-3 ${pending ? "border-zinc-800 bg-zinc-900" : "border-zinc-800 bg-zinc-900/60"}`}>
      <div className="flex items-center justify-between gap-2">
        <span className={`text-xs font-semibold ${buy ? "text-emerald-300" : "text-rose-300"}`}>
          {buy ? `Buy ${TOKEN_B.symbol}` : `Sell ${TOKEN_B.symbol}`}
        </span>
        <StatusChip status={order.status} />
      </div>
      <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 font-mono text-[11px] tabular-nums">
        <span className="text-zinc-500">batch</span>
        <span className="text-right text-zinc-300">#{order.batchSlot.toLocaleString("en-US")}</span>
        <span className="text-zinc-500">in</span>
        <span className="text-right text-zinc-300">
          {fmtToken(order.amountIn, payToken.decimals)} {payToken.symbol}
        </span>
        <span className="text-zinc-500">{pending ? "est. out" : "out"}</span>
        <span className="text-right text-zinc-300">
          {order.amountOut > 0n
            ? `${fmtToken(order.amountOut, getToken.decimals)} ${getToken.symbol}`
            : "—"}
        </span>
        {order.execPrice > 0 && (
          <>
            <span className="text-zinc-500">exec price</span>
            <span className="text-right text-zinc-300">
              {fmtPrice(order.execPrice, 3)} {TOKEN_A.symbol}/{TOKEN_B.symbol}
            </span>
          </>
        )}
        <span className="text-zinc-500">min out</span>
        <span className="text-right text-zinc-500">
          {fmtToken(order.minAmountOut, getToken.decimals, 3)} {getToken.symbol}
        </span>
      </div>
      {order.status === "filled" && (
        <Button
          size="sm"
          onClick={() => onClaim(order.id)}
          className="mt-2.5 h-8 w-full bg-emerald-500 text-xs font-semibold text-zinc-950 hover:bg-emerald-400"
        >
          Claim {fmtToken(order.amountOut, getToken.decimals, 4)} {getToken.symbol}
        </Button>
      )}
      {order.status === "refunded" && (
        <p className="mt-2 flex items-start gap-1.5 text-[10px] leading-relaxed text-amber-300/80">
          <ShieldAlert className="mt-0.5 h-3 w-3 shrink-0" />
          Uniform price P* missed your slippage limit — input returned to your balance.
        </p>
      )}
    </div>
  );
}

export function OrderDrawer() {
  const { snap, drawerOpen, actions } = useSlotProgram();
  const pending = snap.userOrders.filter((o) => o.status === "accumulating").length;
  const claimable = snap.userOrders.filter((o) => o.status === "filled").length;

  const handleClaim = (id: string) => {
    actions.claim(id);
    toast.success("Tokens claimed", { description: `Settled at the batch uniform price P*.` });
  };
  const handleClaimAll = () => {
    const n = snap.userOrders.filter((o) => o.status === "filled").length;
    actions.claimAll();
    toast.success(`${n} order${n === 1 ? "" : "s"} claimed`);
  };

  return (
    <Sheet open={drawerOpen} onOpenChange={actions.setDrawerOpen}>
      <SheetContent side="right" className="w-full border-zinc-800 bg-zinc-950 p-0 sm:max-w-md">
        <SheetHeader className="border-b border-zinc-800 p-4">
          <SheetTitle className="flex items-center gap-2 text-sm text-zinc-100">
            <ListOrdered className="h-4 w-4 text-emerald-400" />
            Your Orders
          </SheetTitle>
          <SheetDescription className="text-xs text-zinc-500">
            {pending > 0 ? `${pending} accumulating in Batch #${snap.slot.toLocaleString("en-US")}` : "no live orders"}
          </SheetDescription>
        </SheetHeader>
        <div className="flex h-[calc(100%-5rem)] flex-col">
          {claimable > 0 && (
            <div className="p-4 pb-2">
              <Button
                onClick={handleClaimAll}
                className="w-full bg-emerald-500 text-xs font-semibold text-zinc-950 hover:bg-emerald-400"
              >
                Claim all ({claimable})
              </Button>
            </div>
          )}
          <ScrollArea className="flex-1 px-4 pb-4">
            <div className="flex flex-col gap-2.5">
              {snap.userOrders.length === 0 && (
                <div className="flex h-40 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-zinc-800 text-center">
                  <ListOrdered className="h-5 w-5 text-zinc-600" />
                  <p className="max-w-48 text-xs leading-relaxed text-zinc-500">
                    Place a swap to watch it accumulate, clear at P*, and settle — all within one slot.
                  </p>
                </div>
              )}
              {[...snap.userOrders].reverse().map((o) => (
                <div key={o.id}>
                  <OrderCard order={o} onClaim={handleClaim} />
                </div>
              ))}
            </div>
          </ScrollArea>
        </div>
      </SheetContent>
    </Sheet>
  );
}
