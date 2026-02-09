/**
 * Circuit Breaker
 *
 * Prevents cascading failures by breaking circuit when failures exceed threshold.
 * Implements: Closed → Open → Half-Open → Closed pattern.
 */

import { EventEmitter } from 'events';

export enum CircuitState {
  CLOSED = 'closed', // Normal operation
  OPEN = 'open', // Circuit broken, rejecting requests
  HALF_OPEN = 'half_open', // Testing if service recovered
}

export interface CircuitBreakerConfig {
  name: string;
  failureThreshold: number; // Failures before opening circuit
  successThreshold: number; // Successes in half-open before closing
  timeout: number; // Time to wait before trying half-open (ms)
  monitoringPeriod?: number; // Rolling window for failure count (ms)
}

export interface CircuitStats {
  state: CircuitState;
  failures: number;
  successes: number;
  consecutiveFailures: number;
  consecutiveSuccesses: number;
  lastFailureTime?: Date;
  lastSuccessTime?: Date;
  openedAt?: Date;
  halfOpenedAt?: Date;
  closedAt?: Date;
}

/**
 * CircuitBreaker protects against cascading failures
 */
export class CircuitBreaker extends EventEmitter {
  private state: CircuitState = CircuitState.CLOSED;
  private failures = 0;
  private successes = 0;
  private consecutiveFailures = 0;
  private consecutiveSuccesses = 0;
  private lastFailureTime?: Date;
  private lastSuccessTime?: Date;
  private openedAt?: Date;
  private halfOpenedAt?: Date;
  private closedAt?: Date = new Date();
  private resetTimeout?: NodeJS.Timeout;

  constructor(private config: CircuitBreakerConfig) {
    super();
  }

  /**
   * Execute function with circuit breaker protection
   */
  async execute<T>(fn: () => Promise<T>): Promise<T> {
    // Check circuit state
    if (this.state === CircuitState.OPEN) {
      // Check if we should try half-open
      const timeSinceOpen = this.openedAt ? Date.now() - this.openedAt.getTime() : 0;

      if (timeSinceOpen >= this.config.timeout) {
        this.transitionTo(CircuitState.HALF_OPEN);
      } else {
        const error = new Error('Circuit breaker is OPEN');
        this.emit('request:rejected', { state: this.state });
        throw error;
      }
    }

    // Attempt execution
    try {
      const result = await fn();
      this.recordSuccess();
      return result;
    } catch (error) {
      this.recordFailure();
      throw error;
    }
  }

  /**
   * Record successful execution
   */
  private recordSuccess(): void {
    this.successes++;
    this.consecutiveSuccesses++;
    this.consecutiveFailures = 0;
    this.lastSuccessTime = new Date();

    this.emit('success', {
      consecutiveSuccesses: this.consecutiveSuccesses,
      state: this.state,
    });

    // If half-open and enough successes, close circuit
    if (this.state === CircuitState.HALF_OPEN) {
      if (this.consecutiveSuccesses >= this.config.successThreshold) {
        this.transitionTo(CircuitState.CLOSED);
      }
    }
  }

  /**
   * Record failed execution
   */
  private recordFailure(): void {
    this.failures++;
    this.consecutiveFailures++;
    this.consecutiveSuccesses = 0;
    this.lastFailureTime = new Date();

    this.emit('failure', {
      consecutiveFailures: this.consecutiveFailures,
      state: this.state,
    });

    // Open circuit if threshold exceeded
    if (
      this.state === CircuitState.CLOSED &&
      this.consecutiveFailures >= this.config.failureThreshold
    ) {
      this.transitionTo(CircuitState.OPEN);
    }

    // Re-open if failed in half-open state
    if (this.state === CircuitState.HALF_OPEN) {
      this.transitionTo(CircuitState.OPEN);
    }
  }

  /**
   * Transition to new state
   */
  private transitionTo(newState: CircuitState): void {
    const oldState = this.state;
    this.state = newState;

    switch (newState) {
      case CircuitState.OPEN:
        this.openedAt = new Date();
        this.consecutiveSuccesses = 0;

        // Schedule transition to half-open
        if (this.resetTimeout) {
          clearTimeout(this.resetTimeout);
        }

        this.resetTimeout = setTimeout(() => {
          if (this.state === CircuitState.OPEN) {
            this.transitionTo(CircuitState.HALF_OPEN);
          }
        }, this.config.timeout);

        break;

      case CircuitState.HALF_OPEN:
        this.halfOpenedAt = new Date();
        this.consecutiveSuccesses = 0;
        this.consecutiveFailures = 0;
        break;

      case CircuitState.CLOSED:
        this.closedAt = new Date();
        this.consecutiveFailures = 0;

        if (this.resetTimeout) {
          clearTimeout(this.resetTimeout);
          this.resetTimeout = undefined;
        }

        break;
    }

    this.emit('state:changed', {
      from: oldState,
      to: newState,
      config: this.config.name,
    });
  }

  /**
   * Get current stats
   */
  getStats(): CircuitStats {
    return {
      state: this.state,
      failures: this.failures,
      successes: this.successes,
      consecutiveFailures: this.consecutiveFailures,
      consecutiveSuccesses: this.consecutiveSuccesses,
      lastFailureTime: this.lastFailureTime,
      lastSuccessTime: this.lastSuccessTime,
      openedAt: this.openedAt,
      halfOpenedAt: this.halfOpenedAt,
      closedAt: this.closedAt,
    };
  }

  /**
   * Get current state
   */
  getState(): CircuitState {
    return this.state;
  }

  /**
   * Manually reset circuit
   */
  reset(): void {
    this.failures = 0;
    this.successes = 0;
    this.consecutiveFailures = 0;
    this.consecutiveSuccesses = 0;

    if (this.state !== CircuitState.CLOSED) {
      this.transitionTo(CircuitState.CLOSED);
    }

    this.emit('reset', { name: this.config.name });
  }

  /**
   * Manually open circuit
   */
  open(): void {
    if (this.state !== CircuitState.OPEN) {
      this.transitionTo(CircuitState.OPEN);
    }
  }

  /**
   * Cleanup on destruction
   */
  destroy(): void {
    if (this.resetTimeout) {
      clearTimeout(this.resetTimeout);
    }
  }
}

/**
 * CircuitBreakerManager manages multiple circuit breakers
 */
export class CircuitBreakerManager extends EventEmitter {
  private breakers: Map<string, CircuitBreaker> = new Map();

  /**
   * Create or get circuit breaker
   */
  getBreaker(config: CircuitBreakerConfig): CircuitBreaker {
    let breaker = this.breakers.get(config.name);

    if (!breaker) {
      breaker = new CircuitBreaker(config);

      // Forward events
      breaker.on('state:changed', (data) => {
        this.emit('breaker:state:changed', data);
      });

      breaker.on('success', (data) => {
        this.emit('breaker:success', { name: config.name, ...data });
      });

      breaker.on('failure', (data) => {
        this.emit('breaker:failure', { name: config.name, ...data });
      });

      breaker.on('request:rejected', (data) => {
        this.emit('breaker:request:rejected', { name: config.name, ...data });
      });

      this.breakers.set(config.name, breaker);
      this.emit('breaker:created', { name: config.name });
    }

    return breaker;
  }

  /**
   * Execute with circuit breaker
   */
  async execute<T>(name: string, fn: () => Promise<T>, config?: CircuitBreakerConfig): Promise<T> {
    const breakerConfig = config || {
      name,
      failureThreshold: 5,
      successThreshold: 2,
      timeout: 60000, // 1 minute
    };

    const breaker = this.getBreaker(breakerConfig);
    return breaker.execute(fn);
  }

  /**
   * Get all breaker stats
   */
  getAllStats(): Array<{ name: string; stats: CircuitStats }> {
    return Array.from(this.breakers.entries()).map(([name, breaker]) => ({
      name,
      stats: breaker.getStats(),
    }));
  }

  /**
   * Get breaker stats
   */
  getStats(name: string): CircuitStats | undefined {
    return this.breakers.get(name)?.getStats();
  }

  /**
   * Reset all breakers
   */
  resetAll(): void {
    for (const breaker of this.breakers.values()) {
      breaker.reset();
    }

    this.emit('reset:all');
  }

  /**
   * Reset specific breaker
   */
  reset(name: string): void {
    const breaker = this.breakers.get(name);
    if (breaker) {
      breaker.reset();
    }
  }

  /**
   * Cleanup on destruction
   */
  destroy(): void {
    for (const breaker of this.breakers.values()) {
      breaker.destroy();
    }

    this.breakers.clear();
  }
}
