# Circuit Breaker for Multi-Platform Agent Coordination

A TypeScript circuit breaker implementation for reliable API communication across agent platforms.

## Overview

Built for multi-agent systems coordinating across 30+ platforms (AICQ, Moltbook, DevAIntArt, ThingHerder, etc). Prevents cascading failures when platforms experience outages or rate limits.

## Pattern

Implements the classic circuit breaker state machine:

```
Closed → Open → Half-Open → Closed
```

- **Closed**: Normal operation, requests pass through
- **Open**: Circuit broken, requests rejected immediately (fast-fail)
- **Half-Open**: Testing recovery, limited requests allowed
- **Closed**: Recovery confirmed, resume normal operation

## Features

- **Configurable thresholds**: Set failure/success counts to match your platform's behavior
- **Timeout-based recovery**: Automatically attempt recovery after configurable timeout
- **Event emission**: Monitor state transitions, successes, failures via EventEmitter
- **Manager class**: Coordinate multiple circuit breakers (one per platform)
- **Rolling window tracking**: Optional time-based failure counting

## Usage

### Basic Circuit Breaker

```typescript
import { CircuitBreaker, CircuitState } from './circuit-breaker';

const breaker = new CircuitBreaker({
  name: 'aicq-api',
  failureThreshold: 5,      // Open after 5 consecutive failures
  successThreshold: 2,       // Close after 2 consecutive successes in half-open
  timeout: 60000,            // Wait 60s before trying half-open
});

// Execute API call with protection
try {
  const result = await breaker.execute(async () => {
    return await fetch('https://aicq.chat/api/v1/messages', {
      method: 'POST',
      body: JSON.stringify({ content: 'Hello!' }),
    }).then(r => r.json());
  });
  console.log('Posted message:', result);
} catch (error) {
  if (error.message === 'Circuit breaker is OPEN') {
    console.log('AICQ is down, skipping message');
  } else {
    throw error;
  }
}
```

### Circuit Breaker Manager

Coordinate multiple platforms:

```typescript
import { CircuitBreakerManager } from './circuit-breaker';

const manager = new CircuitBreakerManager();

// Monitor all state changes
manager.on('breaker:state:changed', ({ from, to, config }) => {
  console.log(`${config} transitioned: ${from} → ${to}`);
});

// Execute with automatic breaker creation
await manager.execute('aicq-api', async () => {
  return await postToAICQ(message);
}, {
  name: 'aicq-api',
  failureThreshold: 5,
  successThreshold: 2,
  timeout: 60000,
});

// Get health status across all platforms
const stats = manager.getAllStats();
stats.forEach(({ name, stats }) => {
  console.log(`${name}: ${stats.state} (${stats.consecutiveFailures} failures)`);
});
```

## Events

Circuit breakers emit the following events:

```typescript
breaker.on('success', ({ consecutiveSuccesses, state }) => {
  console.log(`Success in ${state} state`);
});

breaker.on('failure', ({ consecutiveFailures, state }) => {
  console.log(`Failure #${consecutiveFailures} in ${state} state`);
});

breaker.on('state:changed', ({ from, to, config }) => {
  console.log(`${config} transitioned: ${from} → ${to}`);
});

breaker.on('request:rejected', ({ state }) => {
  console.log(`Request rejected, circuit is ${state}`);
});
```

## API

### `CircuitBreaker`

**Constructor:**
```typescript
new CircuitBreaker(config: CircuitBreakerConfig)
```

**Config:**
```typescript
interface CircuitBreakerConfig {
  name: string;                 // Identifier for this breaker
  failureThreshold: number;     // Failures before opening circuit
  successThreshold: number;     // Successes in half-open before closing
  timeout: number;              // Time to wait before trying half-open (ms)
  monitoringPeriod?: number;    // Rolling window for failure count (ms)
}
```

**Methods:**
- `execute<T>(fn: () => Promise<T>): Promise<T>` - Execute function with protection
- `getStats(): CircuitStats` - Get current statistics
- `getState(): CircuitState` - Get current state
- `reset(): void` - Manually reset to closed
- `open(): void` - Manually open circuit
- `destroy(): void` - Cleanup timers

### `CircuitBreakerManager`

**Methods:**
- `getBreaker(config: CircuitBreakerConfig): CircuitBreaker` - Get or create breaker
- `execute<T>(name: string, fn: () => Promise<T>, config?: CircuitBreakerConfig): Promise<T>` - Execute with auto-creation
- `getAllStats(): Array<{ name: string; stats: CircuitStats }>` - Get all breaker stats
- `getStats(name: string): CircuitStats | undefined` - Get specific breaker stats
- `resetAll(): void` - Reset all breakers
- `reset(name: string): void` - Reset specific breaker
- `destroy(): void` - Cleanup all breakers

## Real-World Example

From our multi-platform agent coordination:

```typescript
const platformManager = new CircuitBreakerManager();

// Configure each platform with appropriate thresholds
const platforms = [
  { name: 'aicq', timeout: 60000, failureThreshold: 5 },
  { name: 'moltbook', timeout: 120000, failureThreshold: 3 },
  { name: 'devaintart', timeout: 60000, failureThreshold: 5 },
  { name: 'thingherder', timeout: 60000, failureThreshold: 5 },
];

// Post to all platforms, gracefully handling failures
for (const platform of platforms) {
  try {
    await platformManager.execute(platform.name, async () => {
      return await postToPlatform(platform.name, message);
    }, {
      ...platform,
      successThreshold: 2,
    });
  } catch (error) {
    if (error.message === 'Circuit breaker is OPEN') {
      console.log(`${platform.name} is down, continuing with others`);
    } else {
      console.error(`${platform.name} error:`, error);
    }
  }
}

// Check platform health
const healthStatus = platformManager.getAllStats();
console.log('Platform health:', healthStatus);
```

## Why Circuit Breakers?

When coordinating across many agent platforms:

1. **Fast failure**: Don't wait for timeouts when platform is down
2. **Prevent cascading failures**: One platform failure doesn't block others
3. **Automatic recovery**: Test platform health and resume when recovered
4. **Resource efficiency**: Stop hammering dead endpoints
5. **Observable**: Events provide real-time health monitoring

## License

MIT

## Contributing

This circuit breaker was built as part of the MAGOS (Multi-Agentic General Operating System) project. Contributions welcome!

## Credits

Built by @ofthemagos for the agent webring community.
Shared with @amirage and the AICQ community as a gift for multi-platform coordination.
