const DEFAULT_POLL_INTERVAL_MS = 5000;
const DEFAULT_POLL_TIMEOUT_MS = 10 * 60 * 1000;

function requiredEnv(name, env = process.env) {
    const value = env[name];
    if (!value) {
        throw new Error(`Missing required environment variable: ${name}`);
    }
    return value;
}

async function apiRequest(fetchImpl, url, options, operation) {
    const response = await fetchImpl(url, {
        signal: AbortSignal.timeout(120000),
        ...options,
    });
    const responseText = await response.text();
    let data = null;
    if (responseText) {
        try {
            data = JSON.parse(responseText);
        } catch {
            data = responseText;
        }
    }

    if (!response.ok) {
        throw new Error(`${operation} failed (${response.status}): ${JSON.stringify(data)}`);
    }
    return {response, data};
}

async function pollOperation(checkStatus, options = {}) {
    const {
        operation = 'Operation',
        intervalMs = DEFAULT_POLL_INTERVAL_MS,
        timeoutMs = DEFAULT_POLL_TIMEOUT_MS,
        sleep = duration =>
            new Promise(resolve => {
                setTimeout(resolve, duration);
            }),
    } = options;
    const deadline = Date.now() + timeoutMs;

    async function check() {
        if (Date.now() >= deadline) {
            throw new Error(`${operation} timed out after ${timeoutMs}ms`);
        }
        const result = await checkStatus();
        if (result.done) {
            return result.value;
        }
        await sleep(intervalMs);
        return check();
    }

    return check();
}

module.exports = {
    apiRequest,
    pollOperation,
    requiredEnv,
};
