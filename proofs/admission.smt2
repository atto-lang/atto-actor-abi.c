; Counterexample to the 64-bit capability subset check.
(set-logic QF_BV)
(declare-const old (_ BitVec 64))
(declare-const next (_ BitVec 64))
(push 1)
(assert (distinct (= (bvand next (bvnot old)) (_ bv0 64)) (= (bvor old next) old)))
(check-sat)
(pop 1)
; Counterexample to subtraction admission versus exact 34-bit total.
(declare-const n (_ BitVec 32))
(declare-const a (_ BitVec 32))
(declare-const b (_ BitVec 32))
(declare-const c (_ BitVec 32))
(define-fun wide ((x (_ BitVec 32))) (_ BitVec 34) ((_ zero_extend 2) x))
(assert (distinct
  (and (bvule a n) (bvule b (bvsub n a)) (bvule c (bvsub (bvsub n a) b)))
  (bvule (bvadd (wide a) (bvadd (wide b) (wide c))) (wide n))))
(check-sat)
