@v10
Feature: Privacy-first learning-circle discovery
  Adult learners may discover compatible peers using coarse learning criteria.
  The product never exposes an exact location and never reveals one-sided interest.

  @p1 @security @regression @db
  Scenario: Learning-circle participation is adult and opt-in
    Given I am an active learner
    When I save a profile without adult confirmation
    Then it is refused with code "ADULT_CONFIRMATION_REQUIRED"

  @p1 @security @regression @db
  Scenario: Candidate output is coarse and data-minimised
    Given two compatible learners opted in in the same city
    When one lists candidates
    Then the result may say "same city" or "same area"
    But it contains no exact address, area text, coordinates, phone or email

  @p1 @regression @db
  Scenario: One-sided interest remains private
    Given learner A expresses interest in learner B
    Then learner B is not told that learner A selected them
    When learner B independently expresses interest in learner A
    Then both learners receive a mutual match

  @p1 @security @regression @db
  Scenario: Same-area-only is not presented as exact distance
    Given my preference is "same area only"
    When another learner is in the same city but a different coarse area
    Then they are not returned as candidates
    And no kilometre distance is calculated or shown

  @p1 @regression @db
  Scenario: Opting out withdraws active visibility
    Given two learners have a mutual match
    When either learner disables their learning-circle profile
    Then the match is no longer returned to either learner
