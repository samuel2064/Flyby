import "dotenv/config";
import Redis from 'ioredis'
import { EventEmitter } from 'events'

/**
 * Redis is optional. When REDIS_URL is unset the service runs in single
 * instance mode: wait-time updates are emitted in-process, exactly like the
 * legacy deploy tree did in production (legacy render.yaml: "Redis is
 * intentionally omitted for the MVP; SSE pub/sub uses an in-memory Map
 * inside the API process").
 *
 * The previous default (`redis://localhost:6379`) was a trap in a deployed
 * environment: the service dialled a loopback address that answers nothing,
 * the health check ping failed, and the API answered 503 on /api/health,
 * which Render reports as an unhealthy deploy. Production has no REDIS_URL
 * today, so the M4 cutover would have hit exactly that.
 */
export type RedisMode = 'redis' | 'in-memory' | 'mock'

function createRedisClient(_label: string) {
  const url = process.env.REDIS_URL
  if (process.env.MOCK_REDIS === '1' || url === 'redis://mock') {
    return null
  }
  if (!url) {
    return null
  }
  return new Redis(url, { retryStrategy: () => null, showFriendlyErrorStack: true })
}

const redisClient = createRedisClient('client')
const redisPub = createRedisClient('pub')
const redisSub = createRedisClient('sub')

/**
 * How wait-time updates travel right now. `redis` means the broker is
 * configured and reachable, `in-memory` means the service is in single
 * instance mode (no REDIS_URL), `mock` means the mock broker is on.
 */
export const redisMode: RedisMode = process.env.MOCK_REDIS === '1'
  ? 'mock'
  : redisClient
    ? 'redis'
    : 'in-memory'

if (redisMode === 'in-memory') {
  console.warn(
    '[redis] REDIS_URL is not set: wait-time updates stay in-process (single instance mode). Set REDIS_URL to share updates across instances.',
  )
}

class MockRedis extends EventEmitter {
  publish(): Promise<number> { return Promise.resolve(0) }
  subscribe(): Promise<void> { return Promise.resolve() }
  onMessage(_data: unknown) { /* no-op */ }
}

const mockRedis = new MockRedis()

function getSafePublisher() {
  return redisPub ?? mockRedis
}

const waitTimeChannel = 'wait_time_updates'

if (redisSub) {
  void redisSub.subscribe(waitTimeChannel, (err) => {
    if (err) console.error('Redis subscribe error:', err)
  })

  redisSub.on('message', (channel, message) => {
    if (channel === waitTimeChannel) {
      try {
        const data = JSON.parse(message) as WaitTimePayload
        waitTimeEmitter.emit('update', data)
      } catch (e) {
        console.error('Failed to parse redis message', e)
      }
    }
  })
}

interface WaitTimePayload {
  checkpointId: string
  minutes: number
  source?: string
  reportType?: string
  reportedAt: Date
}

class WaitTimeEmitter extends EventEmitter {}
const waitTimeEmitter = new WaitTimeEmitter()

async function publishWaitTime(data: WaitTimePayload): Promise<void> {
  const pub = getSafePublisher()
  if (pub instanceof Redis) {
    await pub.publish(waitTimeChannel, JSON.stringify(data))
  } else {
    // In-memory: emit directly so local SSE listeners still work
    waitTimeEmitter.emit('update', data)
  }
}

// Allow Express route to subscribe to updates for a checkpoint
// Use checkpointId="*" to subscribe to all checkpoints
async function subscribeCheckpoint(checkpointId: string, onUpdate: (data: WaitTimePayload) => void): Promise<() => void> {
  const handler = (data: WaitTimePayload) => {
    if (checkpointId === "*" || data.checkpointId === checkpointId) {
      onUpdate(data)
    }
  }
  waitTimeEmitter.on('update', handler)
  return () => waitTimeEmitter.off('update', handler)
}

export { redisClient, redisPub, redisSub, publishWaitTime, subscribeCheckpoint, waitTimeChannel }
