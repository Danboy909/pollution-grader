import React, { useMemo, useState } from "react";

// --- UI primitives ---
const Section = ({ title, children }) => (
  <div className="bg-white rounded-2xl shadow p-5 md:p-6 space-y-3">
    <h2 className="text-xl font-semibold">{title}</h2>
    {children}
  </div>
);
const Label = ({ children }) => (
  <label className="text-sm font-medium text-gray-700">{children}</label>
);
const Select = ({ value, onChange, children }) => (
  <select
    className="w-full rounded-xl border border-gray-300 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-black"
    value={value}
    onChange={(e) => onChange(e.target.value)}
  >
    {children}
  </select>
);
const NumberInput = ({ value, onChange, min = 0, max, step = 1 }) => (
  <input
    type="number"
    min={min}
    max={max}
    step={step}
    value={Number.isFinite(value) ? value : ""}
    onChange={(e) => onChange(e.target.value === "" ? undefined : Number(e.target.value))}
    className="w-full rounded-xl border border-gray-300 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-black"
  />
);
const Toggle = ({ checked, onChange, label }) => (
  <button
    type="button"
    onClick={() => onChange(!checked)}
    className={`flex items-center justify-between w-full rounded-xl border px-3 py-2 transition ${
      checked ? "bg-black text-white border-black" : "bg-white text-gray-800 border-gray-300"
    }`}
  >
    <span>{label}</span>
    <span className={`inline-block h-5 w-10 rounded-full relative transition ${checked ? "bg-white/40" : "bg-gray-200"}`}>
      <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition ${checked ? "right-1" : "left-1"}`} />
    </span>
  </button>
);

// --- helpers ---
function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

// Multi-home scoring helpers
function scoreSingleHome(h) {
  const src = h.homeEnergy || "mixed_grid";
  let base = 0;
  switch (src) {
    case "coal_gas": base = 16; break;
    case "mixed_grid": base = 12; break;
    case "green_tariff": base = 6; break;
    case "solar_heatpump": base = 2; break;
    default: base = 10;
  }
  const size = Number(h.homeSizeM2 || 50);
  const sizeAdj = clamp(size / 50 - 1, 0, 4); // up to +4 for larger homes
  return clamp(base + sizeAdj, 0, 20);
}
function computeHomeScoreFromHomes(homes) {
  if (!Array.isArray(homes) || homes.length === 0) return 10; // neutral default
  const totalArea = homes.reduce((s, h) => s + (Number(h.homeSizeM2) || 0), 0) || homes.length; // avoid /0
  const weighted = homes.reduce(
    (sum, h) => sum + scoreSingleHome(h) * ((Number(h.homeSizeM2) || 1) / totalArea),
    0
  );
  return clamp(weighted, 0, 20);
}

// Offset estimation helpers (illustrative)
function estimateAnnualTonsFromScore(score) {
  const min = 2, max = 20; // tune as desired
  return +(min + (max - min) * (score / 100)).toFixed(1);
}
function buildOffsetOptionsForTons(tons) {
  const treesPerTonPerYear = 45; // ~22 kg CO2/tree/year when mature
  const trees = Math.ceil(tons * treesPerTonPerYear);
  const costLow = Math.round(tons * 15);
  const costHigh = Math.round(tons * 40);
  const dacLow = Math.round(tons * 600);
  const dacHigh = Math.round(tons * 1000);
  return [
    { icon: "🌳", title: "Plant trees (long-term)", detail: `≈ ${trees.toLocaleString()} trees to sequester ~${tons.toFixed(1)} tCO₂e/year once mature.`, note: "Impact is delayed and varies; use verified reforestation." },
    { icon: "✅", title: "Buy verified carbon credits", detail: `Offset ~${tons.toFixed(1)} tCO₂e via high-integrity registries (e.g., Gold Standard/Verra).`, note: `Est. cost: $${costLow.toLocaleString()}–$${costHigh.toLocaleString()} per year.` },
    { icon: "🧊", title: "Durable removal (DAC/BECCS)", detail: `Purchase ~${tons.toFixed(1)} tCO₂e of durable removals.`, note: `Est. cost: $${dacLow.toLocaleString()}–$${dacHigh.toLocaleString()} per year; highest permanence.` },
    { icon: "⚡", title: "Match electricity with renewables", detail: "Match your annual electricity with certified green tariffs/RECs.", note: "Not a direct 1:1 offset; complements reductions." },
  ];
}

// Scoring rubric (0 = best, 100 = worst). Weights sum to 100.
function computeScore(a) {
  // Transport (35)
  let transport = 0;
  switch (a.primaryTransport) {
    case "car_solo": transport = 30; break;
    case "car_carpool": transport = 22; break;
    case "motorcycle": transport = 22; break;
    case "public": transport = 12; break;
    case "bike_walk": transport = 4; break;
    case "work_from_home": transport = 6; break;
    default: transport = 18;
  }
  if (a.hasEV) transport -= 8; // EV benefit
  transport += clamp((a.weeklyKmByCar || 0) / 50, 0, 10); // heavy mileage penalty up to +10
  transport = clamp(transport, 0, 35);

  // Flights per year (20)
  const short = a.flightsShortHaul || 0;  // < 3h
  const longH = a.flightsLongHaul || 0;   // ≥ 3h
  let flights = short * 2 + longH * 6;
  // Advanced: flight class multiplier (economy 1x, business 2x, first 3x)
  const flightClass = a.flightClass || "economy";
  const classMult = flightClass === "first" ? 3 : flightClass === "business" ? 2 : 1;
  flights = clamp(flights * classMult, 0, 20);

  // Home energy (20) — supports multiple homes
  let home = 0;
  if (Array.isArray(a.homes) && a.homes.length > 0) {
    home = computeHomeScoreFromHomes(a.homes);
  } else {
    const single = { homeEnergy: a.homeEnergy, homeSizeM2: a.homeSizeM2 };
    home = scoreSingleHome(single);
  }
  // Advanced: if annual kWh provided, map to 0–20 scale and slightly reduce if on green tariff
  if (Number.isFinite(a.annualKWh)) {
    const k = a.annualKWh;
    const kScore = k <= 1500 ? 4 : k <= 3000 ? 8 : k <= 6000 ? 14 : 20;
    home = clamp(Math.max(home, kScore - (a.onGreenTariff ? 2 : 0)), 0, 20);
  }

  // Diet (15)
  const dietBase =
    a.meatServingsPerWeek <= 1 ? 2 :
    a.meatServingsPerWeek <= 5 ? 5 :
    a.meatServingsPerWeek <= 10 ? 9 : 13;
  // Advanced: dairy factor (servings/week adds up to ~+4 max)
  const dairy = Number.isFinite(a.dairyServingsPerWeek) ? clamp((a.dairyServingsPerWeek / 7) * 4, 0, 4) : 0;
  const diet = clamp(dietBase + (a.foodWasteBinsPerWeek || 0) + dairy, 0, 15);

  // Consumption & Waste (10)
  let stuff = 5 + clamp((a.newClothesPerMonth || 0) - 1, 0, 5);
  if (a.recylesOften) stuff -= 3;
  if (a.composts) stuff -= 2;
  // Advanced: electronics purchase intensity (optional)
  if (a.electronicsYearlySpend && a.electronicsYearlySpend > 0) {
    stuff += clamp(a.electronicsYearlySpend / 1000, 0, 3); // up to +3
  }
  stuff = clamp(stuff, 0, 10);

  // Final score
  const total = clamp(
    Math.round((transport / 35) * 35 + (flights / 20) * 20 + (home / 20) * 20 + (diet / 15) * 15 + (stuff / 10) * 10),
    0,
    100
  );
  return total;
}

function gradeFromScore(s) {
  if (s <= 15) return { grade: "A+", color: "bg-emerald-500" };
  if (s <= 25) return { grade: "A", color: "bg-emerald-600" };
  if (s <= 40) return { grade: "B", color: "bg-lime-600" };
  if (s <= 55) return { grade: "C", color: "bg-yellow-500" };
  if (s <= 75) return { grade: "D", color: "bg-orange-500" };
  if (s <= 90) return { grade: "E", color: "bg-red-500" };
  return { grade: "F", color: "bg-red-700" };
}

function buildTips(a) {
  const tips = [];
  if (a.primaryTransport?.includes("car") && !a.hasEV) tips.push("Try carpooling more often or switch some trips to public transport.");
  if ((a.weeklyKmByCar || 0) > 150) tips.push("Cut weekly car kilometers by combining errands or working from home once a week.");
  if (!a.hasEV && a.primaryTransport?.startsWith("car")) tips.push("Consider an EV or plug-in hybrid for your next vehicle.");
  if ((a.flightsShortHaul || 0) + (a.flightsLongHaul || 0) > 2) tips.push("Reduce flights; opt for trains or offset only after reducing.");
  if (a.homeEnergy === "coal_gas" || a.homeEnergy === "mixed_grid") tips.push("Switch to a green energy tariff or install a heat pump/solar if possible.");
  if ((a.homeSizeM2 || 0) > 100) tips.push("Improve insulation and smart-thermostat scheduling for larger homes.");
  if (a.meatServingsPerWeek > 5) tips.push("Try making two dinners a week plant-based.");
  if ((a.foodWasteBinsPerWeek || 0) > 0) tips.push("Plan meals and store food better to cut food waste.");
  if ((a.newClothesPerMonth || 0) > 2) tips.push("Buy fewer new clothes; consider second-hand or higher-quality items.");
  if (!a.recylesOften) tips.push("Recycle paper, glass, metal, and e-waste regularly.");
  if (!a.composts) tips.push("Start composting organic waste if your city supports it.");
  return tips.slice(0, 6);
}

// --- defaults ---
const defaultAnswers = {
  primaryTransport: "public",
  hasEV: false,
  weeklyKmByCar: 20,
  flightsShortHaul: 0,
  flightsLongHaul: 0,
  homes: [{ homeEnergy: "mixed_grid", homeSizeM2: 60 }],
  // legacy single-home fields (unused when homes[] present)
  homeEnergy: "mixed_grid",
  homeSizeM2: 60,
  meatServingsPerWeek: 3,
  foodWasteBinsPerWeek: 0,
  recylesOften: true,
  composts: false,
  newClothesPerMonth: 1,
  // advanced fields are undefined until user opts in
  carType: undefined,
  fuelEfficiency: undefined,
  flightClass: "economy",
  annualKWh: undefined,
  onGreenTariff: false,
  dairyServingsPerWeek: undefined,
  electronicsYearlySpend: undefined,
};

// --- component ---
export default function PollutionGrader() {
  const [answers, setAnswers] = useState(defaultAnswers);
  const [mode, setMode] = useState("quick"); // "quick" | "advanced" | "mix"

  // Multi-home updaters
  const updateHome = (idx, key, value) =>
    setAnswers((s) => ({
      ...s,
      homes: s.homes.map((h, i) => (i === idx ? { ...h, [key]: value } : h)),
    }));
  const addHome = () =>
    setAnswers((s) => ({ ...s, homes: [...(s.homes || []), { homeEnergy: "mixed_grid", homeSizeM2: 50 }] }));
  const removeHome = (idx) =>
    setAnswers((s) => ({ ...s, homes: s.homes.filter((_, i) => i !== idx) }));

  const score = useMemo(() => computeScore(answers), [answers]);
  const { grade, color } = gradeFromScore(score);
  const tips = useMemo(() => buildTips(answers), [answers]);

  const set = (k) => (v) => setAnswers((s) => ({ ...s, [k]: v }));
  const reset = () => setAnswers(defaultAnswers);

  return (
    <div className="min-h-screen bg-gray-50 text-gray-900">
      <div className="max-w-4xl mx-auto p-5 md:p-8 space-y-6">
        <header className="space-y-2">
          <h1 className="text-3xl md:text-4xl font-bold tracking-tight">Personal Pollution Grader</h1>
          <p className="text-gray-600">Quickly estimate your footprint grade based on everyday choices. This is a rough guide, not a scientific assessment.</p>

          {/* Mode selector */}
          <div className="mt-3 grid sm:grid-cols-3 gap-2">
            <button onClick={() => setMode("quick")} className={`px-3 py-2 rounded-xl border ${mode==='quick'?'bg-black text-white border-black':'bg-white'}`}>⚡ Quick</button>
            <button onClick={() => setMode("advanced")} className={`px-3 py-2 rounded-xl border ${mode==='advanced'?'bg-black text-white border-black':'bg-white'}`}>📊 Advanced</button>
            <button onClick={() => setMode("mix")} className={`px-3 py-2 rounded-xl border ${mode==='mix'?'bg-black text-white border-black':'bg-white'}`}>🎲 Mix (skip as needed)</button>
          </div>
        </header>

        <Section title="Your Grade">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className={`h-16 w-16 rounded-2xl ${color} text-white grid place-items-center text-2xl font-bold`}>{grade}</div>
              <div>
                <div className="text-sm text-gray-500">Score (0 best → 100 worst)</div>
                <div className="text-2xl font-semibold">{score}</div>
              </div>
            </div>
            <div className="w-full md:w-2/3">
              <div className="h-3 w-full bg-gray-200 rounded-full overflow-hidden">
                <div className={`h-full ${color}`} style={{ width: `${score}%` }} />
              </div>
            </div>
          </div>
          <p className="text-sm text-gray-600">Lower is better. Improve specific inputs below to see instant changes.</p>
        </Section>

        <Section title="Transport">
          <div className="grid md:grid-cols-2 gap-4">
            <div>
              <Label>Primary transport</Label>
              <Select value={answers.primaryTransport} onChange={set("primaryTransport")}>
                <option value="car_solo">Car (mostly solo)</option>
                <option value="car_carpool">Car (often carpool)</option>
                <option value="motorcycle">Motorcycle/Scooter</option>
                <option value="public">Public transport</option>
                <option value="bike_walk">Bike / Walk</option>
                <option value="work_from_home">Mostly work from home</option>
              </Select>
            </div>
            <div>
              <Label>Weekly kilometers by car</Label>
              <NumberInput value={answers.weeklyKmByCar} onChange={set("weeklyKmByCar")} min={0} step={10} />
            </div>
            <div>
              <Toggle checked={answers.hasEV} onChange={set("hasEV")} label="I use an electric vehicle for most car trips" />
            </div>
          </div>

          {/* Advanced transport bits */}
          {mode !== "quick" && (
            <div className="grid md:grid-cols-3 gap-4 pt-4">
              <div>
                <Label>Car type (if applicable)</Label>
                <Select value={answers.carType || ""} onChange={set("carType")}>
                  <option value="">Skip</option>
                  <option value="petrol">Petrol</option>
                  <option value="diesel">Diesel</option>
                  <option value="hybrid">Hybrid</option>
                  <option value="ev">Battery EV</option>
                </Select>
              </div>
              <div>
                <Label>Fuel efficiency (L/100km) — optional</Label>
                <NumberInput value={answers.fuelEfficiency} onChange={set("fuelEfficiency")} min={0} step={0.5} />
              </div>
              <div>
                <Label>Flight class</Label>
                <Select value={answers.flightClass || "economy"} onChange={set("flightClass")}>
                  <option value="economy">Economy</option>
                  <option value="business">Business</option>
                  <option value="first">First</option>
                </Select>
              </div>
            </div>
          )}
        </Section>

        <Section title="Flights per Year">
          <div className="grid md:grid-cols-2 gap-4">
            <div>
              <Label>Short-haul (&lt; 3 hours)</Label>
              <NumberInput value={answers.flightsShortHaul} onChange={set("flightsShortHaul")} min={0} />
            </div>
            <div>
              <Label>Long-haul (≥ 3 hours)</Label>
              <NumberInput value={answers.flightsLongHaul} onChange={set("flightsLongHaul")} min={0} />
            </div>
          </div>
        </Section>

        <Section title="Homes">
          <p className="text-sm text-gray-600 mb-2">Add all the homes you live in during a typical year. We’ll weight the impact by floor area.</p>
          <div className="space-y-4">
            {(answers.homes || []).map((home, i) => (
              <div key={i} className="grid md:grid-cols-3 gap-4 border border-gray-200 rounded-xl p-3">
                <div className="md:col-span-2">
                  <Label>Energy source (Home {i + 1})</Label>
                  <Select value={home.homeEnergy} onChange={(v) => updateHome(i, "homeEnergy", v)}>
                    <option value="coal_gas">Mostly coal/gas</option>
                    <option value="mixed_grid">Mixed grid</option>
                    <option value="green_tariff">Green tariff (certified)</option>
                    <option value="solar_heatpump">Solar + heat pump</option>
                  </Select>
                </div>
                <div>
                  <Label>Home size (m²)</Label>
                  <NumberInput value={home.homeSizeM2} onChange={(v) => updateHome(i, "homeSizeM2", v)} min={10} step={10} />
                </div>
                <div className="md:col-span-3 flex justify-end">
                  <button onClick={() => removeHome(i)} className="text-sm px-3 py-1.5 rounded-lg border hover:bg-gray-50">Remove</button>
                </div>
              </div>
            ))}
          </div>
          <div className="pt-3 flex gap-3 items-end flex-wrap">
            <button onClick={addHome} className="px-4 py-2 rounded-xl bg-black text-white">+ Add another home</button>

            {/* Advanced home bits */}
            {mode !== "quick" && (
              <div className="grid md:grid-cols-3 gap-4 w-full">
                <div>
                  <Label>Annual electricity (kWh) — optional</Label>
                  <NumberInput value={answers.annualKWh} onChange={set("annualKWh")} min={0} step={100} />
                </div>
                <div>
                  <Toggle checked={!!answers.onGreenTariff} onChange={set("onGreenTariff")} label="I’m on a certified green tariff" />
                </div>
              </div>
            )}
          </div>
        </Section>

        <Section title="Diet & Waste">
          <div className="grid md:grid-cols-3 gap-4">
            <div>
              <Label>Meat servings / week</Label>
              <NumberInput value={answers.meatServingsPerWeek} onChange={set("meatServingsPerWeek")} min={0} />
            </div>
            <div>
              <Label>Food-waste bins / week</Label>
              <NumberInput value={answers.foodWasteBinsPerWeek} onChange={set("foodWasteBinsPerWeek")} min={0} />
            </div>
            <div>
              <Label>New clothes / month</Label>
              <NumberInput value={answers.newClothesPerMonth} onChange={set("newClothesPerMonth")} min={0} />
            </div>
          </div>

          {/* Advanced diet/waste bits */}
          {mode !== "quick" ? (
            <div className="grid md:grid-cols-3 gap-4 pt-3">
              <div>
                <Label>Dairy servings / week (optional)</Label>
                <NumberInput value={answers.dairyServingsPerWeek} onChange={set("dairyServingsPerWeek")} min={0} />
              </div>
              <Toggle checked={answers.recylesOften} onChange={set("recylesOften")} label="I recycle regularly" />
              <Toggle checked={answers.composts} onChange={set("composts")} label="I compost organic waste" />
            </div>
          ) : (
            <div className="grid md:grid-cols-2 gap-4 pt-3">
              <Toggle checked={answers.recylesOften} onChange={set("recylesOften")} label="I recycle regularly" />
              <Toggle checked={answers.composts} onChange={set("composts")} label="I compost organic waste" />
            </div>
          )}
        </Section>

        <Section title="Offset Ideas (Fun & Illustrative)">
          {(() => {
            const estTons = estimateAnnualTonsFromScore(score);
            const options = buildOffsetOptionsForTons(estTons);
            return (
              <>
                <p className="text-sm text-gray-600">
                  Your current score roughly maps to about <span className="font-semibold">{estTons.toFixed(1)} tCO₂e / year</span>. Here are some playful ways to balance that out — <span className="italic">after</span> you reduce where possible:
                </p>
                <div className="grid md:grid-cols-2 gap-3 mt-3">
                  {options.map((opt, i) => (
                    <div key={i} className="rounded-2xl border border-gray-200 p-4 bg-white">
                      <div className="flex items-center gap-2 mb-1">
                        <div className="text-2xl">{opt.icon}</div>
                        <div className="font-semibold">{opt.title}</div>
                      </div>
                      <div className="text-sm text-gray-800">{opt.detail}</div>
                      {opt.note && <div className="text-xs text-gray-500 mt-1">{opt.note}</div>}
                    </div>
                  ))}
                </div>
                <p className="text-xs text-gray-500 mt-3">
                  Educational estimates only. Prioritize direct reductions; for credits, choose high-integrity options (additionality, permanence, no double counting).
                </p>
              </>
            );
          })()}
        </Section>

        <Section title="Suggestions to Improve">
          {tips.length === 0 ? (
            <p className="text-gray-600">You're doing great! Try tweaking inputs above to see personalized suggestions.</p>
          ) : (
            <ul className="list-disc pl-6 space-y-1 text-gray-800">
              {tips.map((t, i) => (
                <li key={i}>{t}</li>
              ))}
            </ul>
          )}
        </Section>

        <div className="flex items-center gap-3">
          <button onClick={reset} className="px-4 py-2 rounded-xl bg-gray-200 hover:bg-gray-300">Reset</button>
          <button
            onClick={() => navigator?.share?.({ title: "My Pollution Grade", text: `Grade ${grade} (Score ${score})` })}
            className="px-4 py-2 rounded-xl bg-black text-white"
          >
            Share Grade
          </button>
        </div>

        <footer className="text-xs text-gray-500 pt-4">
          Disclaimer: This is an educational estimator using simple heuristics; not a lifecycle analysis. For a more rigorous tool, connect real data sources (utility bills, transit records, footprint APIs) in a future version.
        </footer>
      </div>
    </div>
  );
}
