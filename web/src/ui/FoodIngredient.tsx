/** One ingredient to add: a known food by search, or a new one with its figures, then kept. */
import { useState } from 'react'
import { searchFoods } from '../lib/food'
import { food, type IngredientInput } from '../data/food'
import type { Food } from '../lib/types'
import { Button, Sheet } from './controls'
import { useColumns } from './room'
import type { FoodData } from './foodData'
import { NumberInput, numberOf, TextInput } from './FoodParts'

export type Row = IngredientInput & { key: string }

/** A known food by search, or an unknown one typed in with its figures and kept. */
export function NewIngredient({
  data,
  name: typed = '',
  onAdd,
  onClose,
}: {
  data: FoodData
  name?: string
  onAdd: (row: Row, food: Food) => void
  onClose: () => void
}) {
  const columns = useColumns()
  const [name, setName] = useState(typed)
  const [grams, setGrams] = useState('')
  const [per, setPer] = useState({ kcal: '', protein: '', carbs: '', fat: '', fibre: '' })
  const [picked, setPicked] = useState<string | null>(null)
  const found = picked ? [] : searchFoods(data.foods, name)
  const amount = numberOf(grams)
  const kcal = numberOf(per.kcal)
  const ready = name.trim() !== '' && amount !== null && (picked !== null || kcal !== null)
  const add = async () => {
    if (!ready) return
    const known = data.foods.find((f) => f.id === picked)
    const item =
      known ??
      (await food.addFood(name, {
        kcal,
        protein: numberOf(per.protein),
        carbs: numberOf(per.carbs),
        fat: numberOf(per.fat),
        fibre: numberOf(per.fibre),
      }))
    onAdd(
      {
        key: `new-${item.id}-${Date.now()}`,
        name: item.name,
        food_id: item.id,
        amount,
        unit: 'g',
        grams: amount,
        aisle: item.aisle,
        staple: item.staple,
        optional: 0,
      },
      item,
    )
  }
  const labels = {
    kcal: 'kcal',
    protein: 'Protein g',
    carbs: 'Carbs g',
    fat: 'Fat g',
    fibre: 'Fibre g',
  }
  return (
    <Sheet
      label="Add ingredient"
      title="Add ingredient"
      onClose={onClose}
      closeX
      className={columns > 1 ? 'fd-dialog' : ''}
    >
      <div className="sp fd-add">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (!found[0]) return
            setPicked(found[0].id)
            setName(found[0].name)
          }}
        >
          <TextInput
            label="Food"
            value={name}
            onChange={(v) => {
              setName(v)
              setPicked(null)
            }}
          />
        </form>
        {found.length > 0 && (
          <div className="sp-list">
            {found.map((f) => (
              <button
                type="button"
                key={f.id}
                className="sp-item"
                onClick={() => {
                  setPicked(f.id)
                  setName(f.name)
                }}
              >
                <span>{f.name}</span>
              </button>
            ))}
          </div>
        )}
        <NumberInput label="Grams" value={grams} onChange={setGrams} />
        {!picked && name.trim() !== '' && (
          <>
            <span className="sp-label">New food, per 100 g</span>
            <div className="fd-grid">
              {(Object.keys(labels) as (keyof typeof labels)[]).map((k) => (
                <NumberInput
                  key={k}
                  label={labels[k]}
                  value={per[k]}
                  onChange={(v) => setPer({ ...per, [k]: v })}
                />
              ))}
            </div>
          </>
        )}
        <Button variant="primary" className="sp-big" disabled={!ready} onClick={() => void add()}>
          Add
        </Button>
      </div>
    </Sheet>
  )
}
