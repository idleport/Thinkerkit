import { useState } from 'react'
import { Calculator as CalculatorIcon } from 'lucide-react'

export const meta = {
  id: 'calculator',
  name: '计算器',
  icon: 'Calculator',
  description: '简单的四则运算',
  order: 20
}

const PRECEDENCE = { '+': 1, '-': 1, '*': 2, '/': 2 }

function tokenize(input) {
  const tokens = []
  const re = /\d+\.?\d*|\.\d+|[+\-*/()]/g
  let match
  while ((match = re.exec(input)) !== null) tokens.push(match[0])
  return tokens
}

function toRPN(tokens) {
  const output = []
  const ops = []
  for (const token of tokens) {
    if (/^\d/.test(token) || /^\./.test(token)) {
      output.push(parseFloat(token))
    } else if (token in PRECEDENCE) {
      while (ops.length && PRECEDENCE[ops[ops.length - 1]] >= PRECEDENCE[token]) {
        output.push(ops.pop())
      }
      ops.push(token)
    } else if (token === '(') {
      ops.push(token)
    } else if (token === ')') {
      while (ops.length && ops[ops.length - 1] !== '(') output.push(ops.pop())
      ops.pop()
    }
  }
  while (ops.length) output.push(ops.pop())
  return output
}

function evalRPN(rpn) {
  const stack = []
  for (const token of rpn) {
    if (typeof token === 'number') {
      stack.push(token)
    } else {
      const b = stack.pop()
      const a = stack.pop()
      if (a === undefined || b === undefined) throw new Error('表达式不完整')
      if (token === '+') stack.push(a + b)
      else if (token === '-') stack.push(a - b)
      else if (token === '*') stack.push(a * b)
      else if (token === '/') {
        if (b === 0) throw new Error('不能除以 0')
        stack.push(a / b)
      }
    }
  }
  if (stack.length !== 1) throw new Error('表达式不完整')
  return stack[0]
}

function calculate(expression) {
  const tokens = tokenize(expression)
  if (!tokens.length) throw new Error('空表达式')
  const value = evalRPN(toRPN(tokens))
  if (!Number.isFinite(value)) throw new Error('结果无效')
  // 抹掉浮点误差（如 0.1+0.2）
  return Number(value.toPrecision(12))
}

const KEYS = ['7', '8', '9', '/', '4', '5', '6', '*', '1', '2', '3', '-', '0', '.', '=', '+']

export default function CalculatorTool() {
  const [expression, setExpression] = useState('')
  const [result, setResult] = useState('')
  const [error, setError] = useState('')

  function press(key) {
    setError('')
    if (key === '=') {
      try {
        const value = calculate(expression)
        setResult(String(value))
      } catch (err) {
        setError(err.message || '计算失败')
        setResult('')
      }
      return
    }
    setResult('')
    setExpression((prev) => prev + key)
  }

  function clearAll() {
    setExpression('')
    setResult('')
    setError('')
  }

  function backspace() {
    setResult('')
    setError('')
    setExpression((prev) => prev.slice(0, -1))
  }

  return (
    <section className="panel tool">
      <header className="tool-head">
        <h2><CalculatorIcon /> 计算器</h2>
      </header>

      <div className="calc-display">
        <div className="calc-expr">{expression || '0'}</div>
        <div className={'calc-result' + (error ? ' calc-error' : '')}>
          {error ? error : result ? `= ${result}` : '\u00a0'}
        </div>
      </div>

      <div className="calc-actions">
        <button className="calc-btn calc-fn" onClick={clearAll}>C</button>
        <button className="calc-btn calc-fn" onClick={backspace}>⌫</button>
      </div>

      <div className="calc-grid">
        {KEYS.map((k) => (
          <button
            key={k}
            className={'calc-btn' + (k === '=' ? ' calc-eq' : '')}
            onClick={() => press(k)}
          >
            {k}
          </button>
        ))}
      </div>
    </section>
  )
}
