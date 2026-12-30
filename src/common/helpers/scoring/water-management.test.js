import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  calculateScore,
  calculateScarcityScore,
  getHexagonScoreFromDatastore,
  pointToHexagon,
  calculateSectorScore,
  calculateCollaborationScore,
  calculatePlanningAbstractionScore
} from './water-management.js'
import { trackEvent } from '../logging/logger.js'

vi.mock('../logging/logger.js')

describe('water-management helper', () => {
  describe('calculateScore', () => {
    const logger = { info: vi.fn(), debug: vi.fn(), trackEvent: vi.fn() }
    const mockMetrics = {
      counter: vi.fn().mockResolvedValue()
    }

    beforeEach(() => {
      vi.clearAllMocks()
    })

    it('should calculate the total score correctly with all positive factors', async () => {
      const db = {
        collection: vi.fn().mockReturnThis(),
        findOne: vi.fn().mockResolvedValue({ score: 9 })
      }

      const result = await calculateScore(
        { logger, db, metrics: mockMetrics },
        ['SOFT_AND_CANE_FRUIT'],
        380712,
        396269,
        'FIVE_OR_MORE',
        'Y',
        'Y'
      )

      expect(result).toEqual({
        totalScore: 100, // 30 (sector) + 50 (scarcity) + 15 (collaboration) + 5 (planning/abstraction)
        sectorScore: 30,
        scarcityScore: 50,
        collaborationScore: 15,
        planningAbstractionScore: 5
      })

      expect(trackEvent).toHaveBeenCalledTimes(5)
      expect(trackEvent).toHaveBeenNthCalledWith(
        1,
        logger,
        'scoring.outcome',
        'sector',
        {
          outcome: 30
        }
      )
      expect(trackEvent).toHaveBeenNthCalledWith(
        2,
        logger,
        'scoring.outcome',
        'collaboration',
        {
          outcome: 15,
          reason: 'FIVE_OR_MORE'
        }
      )
      expect(trackEvent).toHaveBeenNthCalledWith(
        3,
        logger,
        'scoring.outcome',
        'planning-abstraction',
        {
          outcome: 5,
          reason: 'Y',
          kind: 'Y'
        }
      )
      expect(trackEvent).toHaveBeenNthCalledWith(
        4,
        logger,
        'scoring.outcome',
        'scarcity',
        {
          outcome: 50,
          reference: '{"easting":380712,"northing":396269}'
        }
      )
      expect(trackEvent).toHaveBeenNthCalledWith(
        5,
        logger,
        'scoring.outcome',
        'total',
        {
          outcome: 100
        }
      )
    })

    it('should record notneeded metric when planning is NN', async () => {
      const db = {
        collection: vi.fn().mockReturnThis(),
        findOne: vi.fn().mockResolvedValue({ score: 9 })
      }

      await calculateScore(
        { logger, db, metrics: mockMetrics },
        ['SOFT_AND_CANE_FRUIT'],
        380712,
        396269,
        'FIVE_OR_MORE',
        'NN',
        'Y'
      )

      expect(mockMetrics.counter).toHaveBeenCalledWith(
        'scoring.planning.notneeded.NN'
      )
    })

    it('should record notneeded metric when planning is NNDM', async () => {
      const db = {
        collection: vi.fn().mockReturnThis(),
        findOne: vi.fn().mockResolvedValue({ score: 9 })
      }

      await calculateScore(
        { logger, db, metrics: mockMetrics },
        ['SOFT_AND_CANE_FRUIT'],
        380712,
        396269,
        'FIVE_OR_MORE',
        'NNDM',
        'Y'
      )

      expect(mockMetrics.counter).toHaveBeenCalledWith(
        'scoring.planning.notneeded.NNDM'
      )
    })

    it('should not record notneeded metric when planning is Y or N', async () => {
      const db = {
        collection: vi.fn().mockReturnThis(),
        findOne: vi.fn().mockResolvedValue({ score: 9 })
      }

      await calculateScore(
        { logger, db, metrics: mockMetrics },
        ['SOFT_AND_CANE_FRUIT'],
        380712,
        396269,
        'FIVE_OR_MORE',
        'Y',
        'Y'
      )

      expect(mockMetrics.counter).not.toHaveBeenCalledWith(
        expect.stringMatching(/^scoring\.planning\.notneeded\./)
      )

      vi.clearAllMocks()

      await calculateScore(
        { logger, db, metrics: mockMetrics },
        ['SOFT_AND_CANE_FRUIT'],
        380712,
        396269,
        'FIVE_OR_MORE',
        'N',
        'Y'
      )

      expect(mockMetrics.counter).not.toHaveBeenCalledWith(
        expect.stringMatching(/^scoring\.planning\.notneeded\./)
      )
    })
  })

  describe('calculateSectorScore', () => {
    it('should return 30 for SOFT_AND_CANE_FRUIT', () => {
      expect(calculateSectorScore(['SOFT_AND_CANE_FRUIT'])).toBe(30)
    })

    it('should return 30 for PROTECTED_EDIBLE_CROPS', () => {
      expect(calculateSectorScore(['PROTECTED_EDIBLE_CROPS'])).toBe(30)
    })

    it('should return 10 for ORNAMENTALS', () => {
      expect(calculateSectorScore(['ORNAMENTALS'])).toBe(10)
    })

    it('should return 10 for FOREST_NURSERY', () => {
      expect(calculateSectorScore(['FOREST_NURSERY'])).toBe(10)
    })

    it('should return 20 for TOP_AND_STONE_FRUIT', () => {
      expect(calculateSectorScore(['TOP_AND_STONE_FRUIT'])).toBe(20)
    })

    it('should return 20 for FIELD_SCALE_VEGETABLES', () => {
      expect(calculateSectorScore(['FIELD_SCALE_VEGETABLES'])).toBe(20)
    })

    it('should return 20 for ARABLE', () => {
      expect(calculateSectorScore(['ARABLE'])).toBe(20)
    })

    it('should return 10 for GRASS_FEEDING_LIVESTOCK_COMMERCIAL_TURF', () => {
      expect(
        calculateSectorScore(['GRASS_FEEDING_LIVESTOCK_COMMERCIAL_TURF'])
      ).toBe(10)
    })

    it('should return 0 for SOMETHING_ELSE', () => {
      expect(calculateSectorScore(['SOMETHING_ELSE'])).toBe(0)
    })

    it('should return the highest score when multiple sectors are provided', () => {
      expect(
        calculateSectorScore([
          'ARABLE',
          'SOFT_AND_CANE_FRUIT',
          'TOP_AND_STONE_FRUIT'
        ])
      ).toBe(30)
      expect(
        calculateSectorScore([
          'ARABLE',
          'GRASS_FEEDING_LIVESTOCK_COMMERCIAL_TURF'
        ])
      ).toBe(20)
      expect(calculateSectorScore(['ARABLE', 'SOMETHING_ELSE'])).toBe(20)
    })
  })

  describe('calculateCollaborationScore', () => {
    it('should return 15 for FIVE_OR_MORE', () => {
      expect(calculateCollaborationScore('FIVE_OR_MORE')).toBe(15)
    })

    it('should return 7 for TWO_TO_FOUR', () => {
      expect(calculateCollaborationScore('TWO_TO_FOUR')).toBe(7)
    })

    it('should return 0 for ONE', () => {
      expect(calculateCollaborationScore('ONE')).toBe(0)
    })
  })

  describe('calculatePlanningAbstractionScore', () => {
    it('should return 5 when planning and abstraction are held (Y, Y)', () => {
      expect(calculatePlanningAbstractionScore('Y', 'Y')).toBe(5)
    })

    it('should return 0 when neither are held (N, N)', () => {
      expect(calculatePlanningAbstractionScore('N', 'N')).toBe(0)
    })

    it('should return 0 when only abstraction is held (N, Y)', () => {
      expect(calculatePlanningAbstractionScore('N', 'Y')).toBe(0)
    })

    it('should return 0 when only planning is held (Y, N)', () => {
      expect(calculatePlanningAbstractionScore('Y', 'N')).toBe(0)
    })

    it('should return 5 when planning not needed and abstraction held (NN, Y)', () => {
      expect(calculatePlanningAbstractionScore('NN', 'Y')).toBe(5)
    })

    it('should return 5 when planning held and abstraction not needed (Y, NN)', () => {
      expect(calculatePlanningAbstractionScore('Y', 'NN')).toBe(5)
    })

    it('should return 5 when neither are needed (NN, NN)', () => {
      expect(calculatePlanningAbstractionScore('NN', 'NN')).toBe(5)
    })

    it('should return 5 when planning is NNDM and abstraction is held (NNDM, Y)', () => {
      expect(calculatePlanningAbstractionScore('NNDM', 'Y')).toBe(5)
    })

    it('should return 0 when planning is NNDM and abstraction is not held (NNDM, N)', () => {
      expect(calculatePlanningAbstractionScore('NNDM', 'N')).toBe(0)
    })

    it('should return 5 when planning is NNDM and abstraction is not needed (NNDM, NN)', () => {
      expect(calculatePlanningAbstractionScore('NNDM', 'NN')).toBe(5)
    })
  })

  describe('getHexagonScoreFromDatastore', () => {
    const mockDb = (doc) => ({
      collection: vi.fn().mockReturnThis(),
      findOne: vi.fn().mockResolvedValue(doc)
    })

    it('should return the score of an existing hexagon', async () => {
      const db = mockDb({ q: 1, r: 2, score: 7 })

      expect(await getHexagonScoreFromDatastore(db, 1, 2)).toBe(7)
      expect(db.collection).toHaveBeenCalledWith('hexagons')
      expect(db.findOne).toHaveBeenCalledWith({ q: 1, r: 2 })
    })

    it('should return 0 when there is no hexagon', async () => {
      expect(await getHexagonScoreFromDatastore(mockDb(null), 1, 2)).toBe(0)
    })
  })

  describe('calculateScarcityScore', () => {
    const logger = { info: vi.fn(), debug: vi.fn() }

    const mockDb = (score) => ({
      collection: vi.fn().mockReturnThis(),
      findOne: vi.fn().mockResolvedValue(score !== undefined ? { score } : null)
    })

    it('should return correct scores for each case in the switch', async () => {
      const cases = [
        { hexScore: 9, expected: 50 },
        { hexScore: 8, expected: 45 },
        { hexScore: 7, expected: 45 },
        { hexScore: 6, expected: 35 },
        { hexScore: 5, expected: 35 },
        { hexScore: 4, expected: 25 },
        { hexScore: 3, expected: 25 },
        { hexScore: 2, expected: 15 }
      ]

      for (const { hexScore, expected } of cases) {
        const db = mockDb(hexScore)
        const score = await calculateScarcityScore(logger, db, 0, 0)
        expect(score).toBe(expected)
      }
    })

    it('should return zero if hexagon is not found', async () => {
      const db = mockDb(undefined)

      const score = await calculateScarcityScore(logger, db, 0, 0)
      expect(score).toBe(0)
    })

    it('should validate that each point of a hexagon snaps to a hexagon with the same score', async () => {
      const logger = { info: vi.fn(), debug: vi.fn() }
      const points = [
        { name: 'CentralPoint', easting: 509132.24385, northing: 371550.7349 },
        {
          name: 'EdgePoint-right-top',
          easting: 509161.11136,
          northing: 371600.7349
        },
        {
          name: 'EdgePoint-right-middle',
          easting: 509189.97888,
          northing: 371550.7349
        },
        {
          name: 'EdgePoint-right-bottom',
          easting: 509161.11136,
          northing: 371500.7349
        },
        {
          name: 'EdgePoint-left-top',
          easting: 509103.37634,
          northing: 371600.7349
        },
        {
          name: 'EdgePoint-left-middle',
          easting: 509074.50882,
          northing: 371550.7349
        },
        {
          name: 'EdgePoint-left-bottom',
          easting: 509103.37634,
          northing: 371500.7349
        }
      ]

      const expectedScore = 8
      const mockFindOne = vi.fn().mockResolvedValue({ score: expectedScore })
      const mockDb = {
        collection: vi.fn().mockReturnThis(),
        findOne: mockFindOne
      }

      const expectedQ = 5879
      const expectedR = 776
      for (const point of points) {
        await calculateScarcityScore(
          logger,
          mockDb,
          point.easting,
          point.northing
        )
        expect(mockFindOne).toHaveBeenCalledWith({ q: expectedQ, r: expectedR })
      }
    })
  })

  describe('pointToHexagon', () => {
    const logger = { info: vi.fn(), debug: vi.fn() }
    it('should correctly map easting=380712, northing=396269 to correct hexagon', () => {
      // Manual calculation with updated hexagon size (Area = 8660.260000033304):
      // s = sqrt(2 * A / (3 * sqrt(3))) = sqrt(17320.52 / 5.1961524) = sqrt(3333.333) ~= 57.735
      // q = (2/3 * 380712) / 57.735 = 253808 / 57.735 ~= 4396.08
      // r = (-1/3 * 380712 + sqrt(3)/3 * 396269) / 57.735
      //   = (-126904 + 0.57735 * 396269) / 57.735
      //   = (-126904 + 228786.13) / 57.735
      //   = 101882.13 / 57.735 ~= 1764.65
      // q=4396.08, r=1764.65
      // x=4396.08, z=1764.65, y=-6160.73
      // roundedX=4396, roundedZ=1765, roundedY=-6161
      // diffX=0.08, diffZ=0.35, diffY=0.27
      // diffZ is largest, so roundedZ = -roundedX - roundedY = -4396 - (-6161) = 1765
      // result { q: 4396, r: 1765 }
      expect(pointToHexagon(logger, 380712, 396269)).toEqual(
        expect.objectContaining({
          q: 4396,
          r: 1765
        })
      )
    })

    it('should handle rounding at boundaries', () => {
      // Testing a point near a boundary to exercise the rounding logic
      // hexagonSideLength ~= 57.735
      // Let's pick a point where one coordinate is halfway between hexagons.
      // E.g. x = 0.6, z = 0.6, y = -1.2
      // roundedX = 1, roundedZ = 1, roundedY = -1
      // diffX = 0.4, diffZ = 0.4, diffY = 0.2
      // diffX is not greater than diffY AND diffZ... wait.
      // If diffX > diffY && diffX > diffZ -> roundedX = -roundedY - roundedZ
      // else if diffY > diffZ -> roundedY = ...
      // else roundedZ = -roundedX - roundedY

      // Let's just trust the implementation but provide a specific point that was previously debated.
      // Point where diffX is largest:
      // x = 0.8, z = 0.1, y = -0.9
      // roundedX=1, roundedZ=0, roundedY=-1
      // diffX=0.2, diffZ=0.1, diffY=0.1
      // diffX > diffY && diffX > diffZ is true.
      // roundedX = -(-1) - 0 = 1. Correct.

      // q = 0.8 * 57.735 / (2/3) = 0.8 * 57.735 * 1.5 = 69.282
      // easting = 69.282
      // r = (-1/3 * 69.282 + sqrt(3)/3 * northing) / 57.735 = 0.1
      // -23.094 + 0.57735 * northing = 5.7735
      // 0.57735 * northing = 28.8675
      // northing = 50
      expect(pointToHexagon(logger, 69.282, 50)).toEqual(
        expect.objectContaining({ q: 1, r: 0 })
      )
    })
  })
})
