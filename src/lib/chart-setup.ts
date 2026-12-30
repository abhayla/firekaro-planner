// Centralized Chart.js registration so charts work out of the box.
import {
  Chart as ChartJS,
  ArcElement,
  BarElement,
  CategoryScale,
  Filler,
  Legend,
  LineElement,
  LinearScale,
  PointElement,
  Tooltip,
  Title,
} from "chart.js";

let registered = false;

export function registerChartJSOnce() {
  if (registered) return;
  ChartJS.register(
    ArcElement,
    BarElement,
    CategoryScale,
    Filler,
    Legend,
    LineElement,
    LinearScale,
    PointElement,
    Tooltip,
    Title,
  );
  registered = true;
}

// Chart colors aligned with FIREKaro theme
export const CHART_COLORS = {
  corpus: "#1550d8",
  lean: "#0a8f66",
  regular: "#f59e0b",
  fat: "#ffb020",
  // Donut segments
  equity: "#1550d8",
  debt: "#0a8f66",
  realEstate: "#26a69a",
  gold: "#eab308",
  cash: "#8f9dbd",
};
