;; Coverage precomputation. Two consecutive ECEF positions per f64x2.
;; Coordinates are km. Every multiply/add keeps the JavaScript order.
;; No fast-math, reciprocal approximation or relaxed SIMD. All storage is
;; scratch. The caller checks the memory budget and writes padding lanes.
(module
  (memory (export "memory") 1 2048)
  (func (export "ray")
      (param $n i32) (param $out i32) (param $refined i32)
      (param $x f64) (param $y f64) (param $z f64)
      (param $nx f64) (param $ny f64) (param $nz f64) (param $sine f64)
      (local $i i32) (local $p i32)
      (local $dx v128) (local $dy v128) (local $dz v128) (local $up v128)
      (local $r v128) (local $bits i32) (local $offset i32)
      (local.set $i (i32.const 0))
      (local.set $p (i32.const 0))
      (local.set $bits (i32.const 0))
      (loop $next
        (local.set $dx (f64x2.sub (v128.load (local.get $p)) (f64x2.splat (local.get $x))))
        (local.set $dy (f64x2.sub (v128.load offset=16 (local.get $p)) (f64x2.splat (local.get $y))))
        (local.set $dz (f64x2.sub (v128.load offset=32 (local.get $p)) (f64x2.splat (local.get $z))))
        (local.set $up (f64x2.add
           (f64x2.add (f64x2.mul (local.get $dx) (f64x2.splat (local.get $nx)))
                      (f64x2.mul (local.get $dy) (f64x2.splat (local.get $ny))))
           (f64x2.mul (local.get $dz) (f64x2.splat (local.get $nz)))))
        ;; For midpoint mode, two negative radial projections need no range.
        (if (i32.or (local.get $refined)
                    (v128.any_true (f64x2.ge (local.get $up) (f64x2.splat (f64.const 0)))))
          (then
            (local.set $r (f64x2.sqrt (f64x2.add
               (f64x2.add (f64x2.mul (local.get $dx) (local.get $dx))
                          (f64x2.mul (local.get $dy) (local.get $dy)))
               (f64x2.mul (local.get $dz) (local.get $dz)))))
            (if (local.get $refined)
              (then
                (v128.store (i32.add (local.get $out) (i32.shl (local.get $i) (i32.const 3)))
                            (f64x2.sub (f64x2.div (local.get $up) (local.get $r))
                                       (f64x2.splat (local.get $sine)))))
              (else
                (local.set $bits (i32.or (local.get $bits)
                  (i32.shl (i64x2.bitmask (f64x2.ge (local.get $up)
                             (f64x2.mul (local.get $r) (f64x2.splat (local.get $sine)))))
                           (local.get $i))))))))
        (local.set $i (i32.add (local.get $i) (i32.const 2)))
        (if (i32.eqz (local.get $refined))
          (then
            (if (i32.or (i32.eqz (i32.and (local.get $i) (i32.const 31)))
                        (i32.ge_u (local.get $i) (local.get $n)))
              (then
                (i32.store (i32.add (local.get $out) (local.get $offset)) (local.get $bits))
                (local.set $offset (i32.add (local.get $offset) (i32.const 4)))
                (local.set $bits (i32.const 0))))))
        (local.set $p (i32.add (local.get $p) (i32.const 48)))
        (br_if $next (i32.lt_u (local.get $i) (local.get $n)))))
  ;; Reduce a bundle of nearby surface observers to a shared, conservative
  ;; horizon plane. Retain a pair of samples whenever *either* can pass.
  ;; Store the first sample's index rather than packing or rounding times.
  (func (export "candidates") (param $n i32) (param $index i32)
      (param $nx f64) (param $ny f64) (param $nz f64) (param $cut f64) (result i32)
    (local $i i32) (local $p i32) (local $size i32) (local $dot v128)
    (loop $next
      (local.set $dot (f64x2.add
        (f64x2.add (f64x2.mul (v128.load (local.get $p)) (f64x2.splat (local.get $nx)))
                   (f64x2.mul (v128.load offset=16 (local.get $p)) (f64x2.splat (local.get $ny))))
        (f64x2.mul (v128.load offset=32 (local.get $p)) (f64x2.splat (local.get $nz)))))
      (if (v128.any_true (f64x2.ge (local.get $dot) (f64x2.splat (local.get $cut))))
        (then
          (i32.store (i32.add (local.get $index) (local.get $size)) (local.get $i))
          (local.set $size (i32.add (local.get $size) (i32.const 4)))))
      (local.set $i (i32.add (local.get $i) (i32.const 2)))
      (local.set $p (i32.add (local.get $p) (i32.const 48)))
      (br_if $next (i32.lt_u (local.get $i) (local.get $n))))
    (local.get $size))

  ;; Evaluate each retained pair in exactly the f64 order of ray above.
  ;; Either lane may lie outside an individual observer's elevation mask.
  (func (export "indexed") (param $out i32) (param $index i32) (param $size i32)
      (param $x f64) (param $y f64) (param $z f64)
      (param $nx f64) (param $ny f64) (param $nz f64) (param $sine f64)
    (local $p i32) (local $i i32) (local $pos i32) (local $bits i32)
    (local $dx v128) (local $dy v128) (local $dz v128) (local $up v128) (local $r v128)
    (memory.fill (local.get $out) (i32.const 0) (i32.sub (local.get $index) (local.get $out)))
    (if (i32.eqz (local.get $size)) (then (return)))
    (loop $next
      (local.set $i (i32.load (local.get $index)))
      (local.set $p (i32.mul (local.get $i) (i32.const 24)))
      (local.set $dx (f64x2.sub (v128.load (local.get $p)) (f64x2.splat (local.get $x))))
      (local.set $dy (f64x2.sub (v128.load offset=16 (local.get $p)) (f64x2.splat (local.get $y))))
      (local.set $dz (f64x2.sub (v128.load offset=32 (local.get $p)) (f64x2.splat (local.get $z))))
      (local.set $up (f64x2.add
        (f64x2.add (f64x2.mul (local.get $dx) (f64x2.splat (local.get $nx)))
                   (f64x2.mul (local.get $dy) (f64x2.splat (local.get $ny))))
        (f64x2.mul (local.get $dz) (f64x2.splat (local.get $nz)))))
      (local.set $r (f64x2.sqrt (f64x2.add
        (f64x2.add (f64x2.mul (local.get $dx) (local.get $dx))
                   (f64x2.mul (local.get $dy) (local.get $dy)))
        (f64x2.mul (local.get $dz) (local.get $dz)))))
      (local.set $bits (i64x2.bitmask (f64x2.ge (local.get $up)
        (f64x2.mul (local.get $r) (f64x2.splat (local.get $sine))))))
      (local.set $pos (i32.add (local.get $out)
        (i32.and (i32.shr_u (local.get $i) (i32.const 3)) (i32.const -4))))
      (i32.store (local.get $pos) (i32.or (i32.load (local.get $pos))
        (i32.shl (local.get $bits) (local.get $i))))
      (local.set $index (i32.add (local.get $index) (i32.const 4)))
      (local.set $size (i32.sub (local.get $size) (i32.const 4)))
      (br_if $next (local.get $size))))

  ;; Retain all zero-crossing brackets and each local extremum plus immediate
  ;; neighbors. Only monotone interiors of one sign may be dropped. Plateaus
  ;; with zero slope are explicitly covered by >= and <= below.
  (func (export "anchors") (param $n i32) (param $m i32) (param $out i32) (result i32)
      (local $i i32) (local $count i32)
      (local $a f64) (local $b f64) (local $c f64)
      (local.set $i (i32.const 1))
      (local.set $b (f64.load (local.get $m)))
      (local.set $c (f64.load offset=8 (local.get $m)))
      (loop $next
        (local.set $a (local.get $b))
        (local.set $b (local.get $c))
        (local.set $m (i32.add (local.get $m) (i32.const 8)))
        (local.set $c (f64.load offset=8 (local.get $m)))
        (if (i32.or
               (i32.ne (f64.ge (local.get $a) (f64.const 0)) (f64.ge (local.get $b) (f64.const 0)))
               (i32.or (i32.and (f64.gt (local.get $b) (local.get $a)) (f64.ge (local.get $b) (local.get $c)))
                       (i32.and (f64.lt (local.get $b) (local.get $a)) (f64.le (local.get $b) (local.get $c)))))
          (then
            (i32.store (i32.add (local.get $out) (i32.shl (local.get $count) (i32.const 2))) (local.get $i))
            (local.set $count (i32.add (local.get $count) (i32.const 1)))))
        (local.set $i (i32.add (local.get $i) (i32.const 1)))
        (br_if $next (i32.lt_u (local.get $i) (i32.sub (local.get $n) (i32.const 1)))))
      (local.get $count)))
