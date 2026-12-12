import { describe, expect, it } from 'vitest'
import { LogParser, type LogEvent } from './parser'

function run(lines: string[]): { events: LogEvent['type'][]; parser: LogParser; ended: unknown[] } {
  const events: LogEvent['type'][] = []
  const ended: unknown[] = []
  const parser = new LogParser((type, data) => {
    events.push(type)
    if (type === 'matchEnd') ended.push(data)
  })
  parser.feed(lines)
  return { events, parser, ended }
}

describe('LogParser', () => {
  it('reads the local name, lobby and roster with teams', () => {
    const { events, parser } = run([
      'Log: GetPersonaName Rook',
      'Log: [LOBBY] Enter to lobby (id: 123)',
      'Log: [LOBBY] Incoming client Viper:76561198000000002 to lobby',
      'Log: Start loading battle... map: Riga, scenario: 5v5',
      'Log: Player list:',
      'ID: 76561198000000001, Name: Rook, Team: Alpha',
      'ID: 76561198000000002, Name: Viper, Team: Bravo',
      'Log: FID:998877'
    ])
    const snap = parser.snapshot()
    expect(snap.localName).toBe('Rook')
    expect(snap.current?.map).toBe('Riga')
    expect(snap.current?.fid).toBe('998877')
    expect(snap.current?.players).toEqual([
      { id: '76561198000000001', name: 'Rook', team: 'Alpha' },
      { id: '76561198000000002', name: 'Viper', team: 'Bravo' }
    ])
    expect(events).toContain('matchStart')
    expect(events).toContain('roster')
  })

  it('fills in teams for players first seen without one', () => {
    const { parser } = run([
      'Log: Start loading battle... map: Riga, scenario: 5v5',
      'Log: Room: (GameRoom|1), Client: (Viper|222)',
      'Log: Player list:',
      'ID: 222, Name: Viper, Team: Bravo'
    ])
    expect(parser.snapshot().current?.players).toEqual([{ id: '222', name: 'Viper', team: 'Bravo' }])
  })

  it('ends the match on GameController dispose', () => {
    const { ended, parser } = run([
      'Log: Start loading battle... map: Riga, scenario: 5v5',
      'Log: Player list:',
      'ID: 1, Name: A, Team: Alpha',
      'Log: GameController dispose called'
    ])
    expect(ended).toHaveLength(1)
    expect(parser.snapshot().current).toBeNull()
  })
})
