(function (root) {
  'use strict';
  // Люди копируют суммы как есть: «1 234,56 ₽», «1.234,56», «8 м³». Приводим к обычному числу, сомнительное не угадываем.
  function clean(value) {
    const text = String(value ?? '').replace(/[\s\u00a0\u202f]/g, '').replace(/^[−–—]/, '-')
      .replace(/(?:₽|руб(?:\.|лей|ля|ль)?|р\.?|м³|м3|м²|м2|квт[·*.]?ч|гкал)$/i, '');
    if (/^-?\d{1,3}(\.\d{3})+,\d+$/.test(text)) return text.replace(/\./g, '');
    if (/^-?\d{1,3}(,\d{3})+\.\d+$/.test(text)) return text.replace(/,/g, '');
    return text;
  }

  function number(value, name) {
    const text = clean(value).replace(',', '.');
    if (!/^\d+(\.\d+)?$/.test(text)) throw new Error('Укажите ' + name + ': число не меньше нуля.');
    const result = Number(text);
    if (!Number.isFinite(result) || result > 1e9) throw new Error('Проверьте ' + name + ': слишком большое число.');
    return result;
  }
  function cents(value) {
    if (!Number.isFinite(value) || Math.abs(value) > 1e12) throw new Error('Результат слишком большой. Проверьте введенные значения.');
    return Math.sign(value) * Math.round((Math.abs(value) + Number.EPSILON * Math.max(1, Math.abs(value))) * 100);
  }
  // Keep decimal inputs as integer fractions until the line is rounded.
  function decimal(value, name) {
    number(value, name);
    const [whole, fraction=''] = clean(value).replace(',','.').split('.');
    if (fraction.length > 30) throw new Error('Слишком много знаков после запятой.');
    return {n:BigInt(whole+fraction), d:10n**BigInt(fraction.length)};
  }
  const multiply = (a,b) => ({n:a.n*b.n,d:a.d*b.d});
  const plus = (a,b) => ({n:a.n*b.d+b.n*a.d,d:a.d*b.d});
  const numeric = a => Number(a.n)/Number(a.d);
  function rounded(a) {
    if (a.n > 1000000000000n*a.d) throw new Error('Результат слишком большой. Проверьте введенные значения.');
    return Number((a.n*200n+a.d)/(2n*a.d));
  }
  function signedCents(value,name) {
    const text=clean(value);
    if(!/^-?\d+([.,]\d+)?$/.test(text))throw new Error('Проверьте '+name+': нужна сумма, например 350,40.');
    return (text.startsWith('-')?-1:1)*rounded(decimal(text.replace(/^-/,'') ,name));
  }
  function calculate(row) {
    try {
      let volume, formula;
      if (row.mode === 'meter') {
        const previous = number(row.previous, 'предыдущие показания');
        const current = number(row.current, 'текущие показания');
        if (current < previous) throw new Error('Текущие показания меньше предыдущих. Проверьте счетчик и цифры.');
        const before=decimal(row.previous), after=decimal(row.current);
        volume=plus(after,{n:-before.n,d:before.d});
        if(volume.n<0n) throw new Error('Текущие показания меньше предыдущих.');
        formula = '(' + current + ' − ' + previous + ')';
      } else if (row.mode === 'norm') {
        const residents = number(row.residents, 'число проживающих');
        if (!Number.isInteger(residents) || residents < 1) throw new Error('Число проживающих должно быть целым и не меньше 1.');
        const norm = number(row.norm, 'норматив');
        const coefficient = number(row.coefficient, 'коэффициент');
        if (coefficient <= 0) throw new Error('Коэффициент должен быть больше нуля.');
        volume = multiply(multiply(decimal(row.residents),decimal(row.norm)),decimal(row.coefficient));
        formula = residents + ' × ' + norm + ' × ' + coefficient;
      } else {
        volume = decimal(row.quantity, 'объем или площадь');
        formula = String(numeric(volume));
      }
      const rate = number(row.rate, row.mode === 'hot' ? 'тариф на холодную воду' : 'тариф');
      const basis = String(row.rateBasis ?? '1');
      if (!['1', '1000'].includes(basis)) throw new Error('Выберите единицу тарифа: за 1 или за 1000.');
      const quantity=numeric(volume);
      let total=multiply(volume,decimal(row.rate));
      total.d*=BigInt(basis);
      formula += ' × ' + rate;
      if (basis === '1000') formula += ' / 1000';
      if (row.mode === 'hot') {
        const heatPerCube = number(row.heatPerCube, 'расход тепла на подогрев кубометра');
        const heatRate = number(row.heatRate, 'тариф на тепловую энергию');
        total=plus(total,multiply(volume,multiply(decimal(row.heatPerCube),decimal(row.heatRate))));
        formula += ' + ' + quantity + ' × ' + heatPerCube + ' × ' + heatRate;
      }
      const factor = String(row.factor ?? '').trim() === '' ? 1 : number(row.factor, 'повышающий коэффициент');
      if (factor <= 0) throw new Error('Коэффициент должен быть больше нуля.');
      if (factor !== 1) { total=multiply(total,decimal(row.factor)); formula = '(' + formula + ') × ' + factor; }
      const correction = String(row.correction ?? '').trim() === '' ? 0 : signedCents(row.correction, 'перерасчет');
      const expected = rounded(total) + correction;
      if (correction) formula += (correction < 0 ? ' − ' : ' + ') + Math.abs(correction)/100;
      const billed = String(row.billed ?? '').trim() === '' ? null : signedCents(row.billed, 'начисление из квитанции');
      return { ok: true, quantity, expected, billed, difference: billed === null ? null : billed - expected, formula };
    } catch (error) { return { ok: false, error: error.message }; }
  }
  // До 2 копеек на строку - обычное округление: объем в квитанции напечатан короче, чем считал исполнитель.
  const mismatch = difference => Math.abs(difference) > 2;
  const api = {clean, number, cents, calculate, mismatch };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Zhkh = api;
})(typeof globalThis === 'undefined' ? this : globalThis);
