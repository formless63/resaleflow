import { type FormEvent, useState } from "react";
import { calculateListingEconomics } from "./research-pricing";

type PricingProps = {
	price?: string;
	currency?: string;
	cost?: string;
};

type Calculation = ReturnType<typeof calculateListingEconomics>;

const fieldClass =
	"min-h-9 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring";

function PricingResults({ result }: { result: Calculation }) {
	const { estimate, breakEven, scenarios, assumptions } = result;
	if (estimate.status === "invalid") {
		return (
			<div
				role="alert"
				className="rounded-md border border-destructive p-3 text-sm"
			>
				<p className="font-semibold">Check pricing inputs</p>
				<ul className="list-inside list-disc">
					{estimate.issues.map(({ code, path, message }) => (
						<li key={`${code}:${path}`}>{message}</li>
					))}
				</ul>
			</div>
		);
	}
	const currencyCode = assumptions.currency.code;
	const money = (value: string | null) =>
		value === null ? "Unknown" : `${currencyCode} ${value}`;
	const ratio = (value: string | null) =>
		value === null ? "Unknown" : `${value}%`;
	const outputs = [
		["Fee estimate", money(estimate.fees.total)],
		["Net proceeds before seller costs", money(estimate.netProceeds)],
		["Estimated profit", money(estimate.profit)],
		[
			"Break-even price",
			money(breakEven.status === "invalid" ? null : breakEven.price),
		],
		["Margin", ratio(estimate.marginPercent)],
		["ROI", ratio(estimate.roiPercent)],
	];
	return (
		<div role="status" className="grid gap-3">
			<dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
				{outputs.map(([label, value]) => (
					<div key={label} className="rounded-md border bg-background p-2">
						<dt className="text-xs text-muted-foreground">{label}</dt>
						<dd className="text-sm font-semibold tabular-nums">{value}</dd>
					</div>
				))}
			</dl>
			{estimate.status === "incomplete" && (
				<p className="text-sm text-muted-foreground">
					Enter the remaining cost and fee assumptions to complete the estimate.
				</p>
			)}
			{breakEven.status !== "invalid" &&
				breakEven.reason?.code === "not_certified" && (
					<p className="text-sm text-muted-foreground">
						The solver could not certify a break-even price.
					</p>
				)}
			{scenarios.map(({ name, estimate: scenario }) => (
				<p key={name} className="text-sm">
					{name}:{" "}
					{scenario.status === "invalid"
						? "Check the price precision and assumptions."
						: `${money(scenario.profit)} estimated profit`}
				</p>
			))}
		</div>
	);
}

export function PricingPanel({ price, currency, cost }: PricingProps) {
	const [feeMode, setFeeMode] = useState("unknown");
	const [result, setResult] = useState<Calculation | null>(null);
	const [invalid, setInvalid] = useState(false);

	function calculate(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const fields = new FormData(event.currentTarget);
		const reading = (key: string) => String(fields.get(key) ?? "").trim();
		const amount = (key: string) => reading(key) || null;
		const alternative = amount("alternative");

		try {
			setResult(
				calculateListingEconomics({
					currency: {
						code: reading("currency").toUpperCase(),
						exponent: Number(reading("exponent")),
					},
					rounding: "half-up",
					priceBasis: reading("priceBasis"),
					price: amount("price"),
					quantity: Number(reading("quantity")),
					costBasis: amount("cost"),
					buyerShipping: amount("buyerShipping"),
					postage: amount("postage"),
					packaging: amount("packaging"),
					feePolicy:
						feeMode === "custom"
							? {
									reference: reading("reference"),
									rules: [
										{
											id: "operator-fee",
											category: "marketplace",
											basis: ["items"],
											percent: amount("percent"),
											fixed: amount("fixed"),
										},
									],
								}
							: feeMode === "none"
								? {
										reference: "Operator supplied zero-fee scenario",
										rules: [],
									}
								: null,
					scenarios: alternative
						? [{ name: "Alternative price", price: alternative }]
						: [],
				}),
			);
			setInvalid(false);
		} catch {
			setResult(null);
			setInvalid(true);
		}
	}

	return (
		<section
			aria-label="Pricing estimate"
			className="grid gap-3 rounded-lg border bg-card p-4"
		>
			<div>
				<h3 className="text-base font-semibold">Pricing estimate</h3>
				<p className="text-sm text-muted-foreground">
					Blank amounts stay unknown. Currency precision controls half-up
					rounding.
				</p>
			</div>
			<form
				onSubmit={calculate}
				onChange={() => {
					setResult(null);
					setInvalid(false);
				}}
				className="grid gap-3"
			>
				<div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
					<label className="grid gap-1 text-xs font-medium">
						Offer price
						<input
							key={`price:${price}`}
							name="price"
							className={fieldClass}
							inputMode="decimal"
							defaultValue={price}
							placeholder="Unknown"
						/>
					</label>
					<label className="grid gap-1 text-xs font-medium">
						Price applies to
						<select
							name="priceBasis"
							className={fieldClass}
							defaultValue="unit"
						>
							<option value="unit">One unit</option>
							<option value="bundle">The whole order</option>
						</select>
					</label>
					<label className="grid gap-1 text-xs font-medium">
						Units in this order
						<input
							name="quantity"
							className={fieldClass}
							type="number"
							defaultValue={1}
							min={1}
							max={1_000_000}
							step={1}
							required
						/>
					</label>
					<label className="grid gap-1 text-xs font-medium">
						Currency code
						<input
							key={`currency:${currency}`}
							name="currency"
							className={fieldClass}
							autoComplete="off"
							defaultValue={currency ?? "USD"}
							minLength={3}
							maxLength={3}
							required
						/>
					</label>
					<label className="grid gap-1 text-xs font-medium">
						Currency decimal places
						<select name="exponent" className={fieldClass} defaultValue="2">
							<option value="0">0</option>
							<option value="1">1</option>
							<option value="2">2</option>
							<option value="3">3</option>
							<option value="4">4</option>
						</select>
					</label>
					<label className="grid gap-1 text-xs font-medium">
						Cost basis for this order
						<input
							key={`cost:${cost}`}
							name="cost"
							className={fieldClass}
							inputMode="decimal"
							defaultValue={cost}
							placeholder="Unknown"
						/>
					</label>
					{[
						["buyerShipping", "Buyer-paid shipping"],
						["postage", "Seller-paid postage"],
						["packaging", "Packaging"],
						["alternative", "Alternative offer price"],
					].map(([name, label]) => (
						<label key={name} className="grid gap-1 text-xs font-medium">
							{label}
							<input
								name={name}
								className={fieldClass}
								inputMode="decimal"
								placeholder={name === "alternative" ? "Optional" : "Unknown"}
							/>
						</label>
					))}
					<label className="grid gap-1 text-xs font-medium">
						Marketplace fees
						<select
							name="feeMode"
							className={fieldClass}
							value={feeMode}
							onChange={(event) => setFeeMode(event.currentTarget.value)}
						>
							<option value="unknown">Unknown</option>
							<option value="custom">Enter a fee assumption</option>
							<option value="none">Zero fees</option>
						</select>
					</label>
				</div>
				{feeMode === "custom" && (
					<div className="grid gap-3 sm:grid-cols-3">
						<label className="grid gap-1 text-xs font-medium">
							Fee assumption source
							<input
								name="reference"
								className={fieldClass}
								maxLength={500}
								required
							/>
						</label>
						<label className="grid gap-1 text-xs font-medium">
							Fee percent of item price
							<input
								name="percent"
								className={fieldClass}
								inputMode="decimal"
								placeholder="0 if no percentage fee"
							/>
						</label>
						<label className="grid gap-1 text-xs font-medium">
							Fixed fee per order
							<input
								name="fixed"
								className={fieldClass}
								inputMode="decimal"
								placeholder="0 if no fixed fee"
							/>
						</label>
					</div>
				)}
				<button
					type="submit"
					className="min-h-9 justify-self-start rounded-md bg-primary px-3 text-sm font-semibold text-primary-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
				>
					Calculate estimate
				</button>
			</form>
			{invalid && (
				<p role="alert" className="text-sm text-destructive">
					Check the currency code, quantities and decimal amounts.
				</p>
			)}
			{result && <PricingResults result={result} />}
		</section>
	);
}
