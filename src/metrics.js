function metricKey(name, labels) {
  const labelKey = Object.entries(labels).sort(([left], [right]) => left.localeCompare(right)).map(([key, value]) => `${key}=${value}`).join(',');
  return `${name}|${labelKey}`;
}

function escapeLabel(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}

export class MetricsRegistry {
  #counters = new Map();
  #histograms = new Map();

  increment(name, labels = {}, value = 1) {
    const key = metricKey(name, labels);
    const current = this.#counters.get(key);
    this.#counters.set(key, { name, labels, value: (current?.value || 0) + value });
  }

  observe(name, value, labels = {}) {
    const key = metricKey(name, labels);
    const current = this.#histograms.get(key) || { name, labels, count: 0, sum: 0 };
    current.count += 1;
    current.sum += value;
    this.#histograms.set(key, current);
  }

  toPrometheus() {
    const lines = [];
    for (const metric of this.#counters.values()) {
      lines.push(`${metric.name}${formatLabels(metric.labels)} ${metric.value}`);
    }
    for (const metric of this.#histograms.values()) {
      const labels = formatLabels(metric.labels);
      lines.push(`${metric.name}_count${labels} ${metric.count}`);
      lines.push(`${metric.name}_sum${labels} ${metric.sum}`);
    }
    return `${lines.join('\n')}\n`;
  }
}

function formatLabels(labels) {
  const entries = Object.entries(labels).sort(([left], [right]) => left.localeCompare(right));
  return entries.length === 0 ? '' : `{${entries.map(([key, value]) => `${key}="${escapeLabel(value)}"`).join(',')}}`;
}